import { z } from 'zod';
import {
  AgentId,
  AgentWithRuntime,
  LivePlatformSnapshot,
} from '../../features/ai/types/ai.js';
import {
  getSupabaseServerConfig,
  isSupabaseAuthRequired,
  JwtVerifier,
  redactSensitiveText,
  RuntimeEnvironmentMode,
  sharedHttpRateLimiter,
  SlidingWindowRateLimiter,
  verifyServerRequestAuth,
} from '../auth/authMiddleware.js';
import { executeOlharChat, OrchestrationError } from '../orchestration/orchestrator.js';
import {
  AiModelProvider,
  getActiveServerProviderInfo,
  synthesizeSpeechServer,
  transcribeAudioServer,
} from '../providers/aiProvider.js';
import { OLHAR_AGENTS } from './agents/definitions.js';
import { INNGEST_FUNCTION_SPECS } from './inngestContracts.js';
import { sharedIsolatedTestRepo } from './isolatedTestStore.js';
import { sharedLiveWorkspaceRepo } from './liveWorkspaceStore.js';
import type { AiPersistenceRepository } from './supabaseContracts.js';
import { SupabasePersistenceError } from './supabaseRepository.js';

const agentIdSchema = z.enum([
  'olhar-orchestrator',
  'olhar-sales',
  'olhar-marketing',
  'olhar-support',
  'olhar-finance',
  'olhar-intelligence',
  'olhar-management',
  'olhar-prospecting',
  'olhar-automation',
]);

const attachmentSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(['image', 'file']),
  name: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(120),
  sizeBytes: z.number().int().nonnegative().max(10_000_000),
  dataUrl: z.string().max(4_000_000).optional(),
  textContent: z.string().max(60_000).optional(),
});

const chatSchema = z
  .object({
    organizationId: z.string().min(1),
    userId: z.string().min(1).optional(),
    conversationId: z.string().min(1).optional(),
    agentId: agentIdSchema,
    mode: z.enum(['manual', 'assisted', 'autonomous']),
    message: z.string().trim().max(4000).default(''),
    leadId: z.string().nullable().optional(),
    idempotencyKey: z.string().min(4),
    inputChannel: z.enum(['text', 'voice']).optional(),
    language: z.enum(['pt-PT', 'pt-BR', 'en-US', 'en-GB']).optional(),
    attachments: z.array(attachmentSchema).max(5, 'Máximo de 5 anexos por mensagem.').optional(),
    platformSnapshot: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (data) =>
      data.message.length > 0 ||
      (Array.isArray(data.attachments) && data.attachments.length > 0),
    {
      message: 'A mensagem não pode estar vazia.',
      path: ['message'],
    },
  );

const syncSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  platformSnapshot: z.record(z.string(), z.unknown()),
});

const transcribeSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  audioBase64: z.string().min(16, 'Áudio vazio ou inválido.').max(5_000_000),
  mimeType: z.string().min(3).max(120).default('audio/webm'),
  language: z.string().min(2).max(12).optional(),
});

const speakSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  text: z.string().trim().min(1, 'Texto vazio para leitura em voz.').max(3500),
  voice: z
    .enum(['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'])
    .optional(),
  language: z.enum(['pt-PT', 'pt-BR', 'en-US', 'en-GB']).optional(),
});

export interface ApiResponseShape {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
  rawBody?: string;
}

import type { SupabaseCommunicationRepository } from '../communication/supabaseCommunicationRepo.js';

export interface RouterRuntimeOptions {
  headers?: Record<string, string | string[] | undefined>;
  signal?: AbortSignal;
  overrideAuthMode?: RuntimeEnvironmentMode;
  jwtVerifier?: JwtVerifier;
  repositoryFactory?: (jwt: string) => AiPersistenceRepository;
  fallbackTestRepo?: AiPersistenceRepository;
  communicationRepo?: SupabaseCommunicationRepository;
  rateLimiter?: SlidingWindowRateLimiter;
  provider?: AiModelProvider;
  requireRealOpenAi?: boolean;
}

export function handleGetHealth(): ApiResponseShape {
  const supabaseConfigured = getSupabaseServerConfig() !== null;
  const authRequired = isSupabaseAuthRequired();
  const providerInfo = getActiveServerProviderInfo();
  return {
    status: 200,
    body: {
      ok: true,
      service: 'olhar-ai-core',
      environmentMode: authRequired ? 'supabase-auth' : 'live-workspace',
      authRequired,
      supabaseServerConfigured: supabaseConfigured,
      providerConfigured: providerInfo.configured,
      activeProvider: providerInfo.origin,
      inngestSpecsRegistered: INNGEST_FUNCTION_SPECS.length,
      timestamp: Date.now(),
    },
  };
}

export function handleGetAgents(
  repo: AiPersistenceRepository = sharedLiveWorkspaceRepo,
): ApiResponseShape {
  const agents: AgentWithRuntime[] = OLHAR_AGENTS.map((a) => ({
    ...a,
    metrics: repo.getAgentMetrics(a.id as AgentId),
  }));
  const providerInfo = getActiveServerProviderInfo();
  return {
    status: 200,
    body: {
      agents,
      providerOrigin: providerInfo.origin,
    },
  };
}

export async function handleGetContext(
  organizationId?: string,
  userId?: string,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: organizationId,
    requestedUserId: userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const { repository, orgContext, authMode } = auth.context;
  const supabaseServerConfigured = getSupabaseServerConfig() !== null;

  try {
    const [policy, leads] = await Promise.all([
      repository.getPolicy(orgContext.organizationId),
      repository.getLeadsForOrg(orgContext.organizationId),
    ]);

    return {
      status: 200,
      body: {
        authMode,
        supabaseServerConfigured,
        availableContexts:
          authMode === 'isolated-test'
            ? sharedIsolatedTestRepo.getOrganizations()
            : [orgContext],
        activeContext: orgContext,
        policy,
        leads,
        inngestSpecs: INNGEST_FUNCTION_SPECS,
        supabaseReadyTables: [
          'profiles',
          'organizations',
          'organization_members',
          'organization_invitations',
          'role_permissions',
          'clients',
          'client_contacts',
          'leads',
          'lead_events',
          'activities',
          'appointments',
          'crm_settings',
          'ai_agents',
          'ai_agent_assignments',
          'ai_execution_policies',
          'ai_conversations',
          'ai_messages',
          'ai_agent_runs',
          'ai_audit_logs',
          'notifications',
          'integrations',
          'automation_workflows',
          'automation_runs',
          'communication_channels',
          'communication_consents',
          'communication_templates',
          'communication_conversations',
          'communication_messages',
          'communication_calls',
          'communication_assignments',
          'communication_handoffs',
          'communication_usage',
          'communication_audit_logs',
          'autonomous_missions',
          'security_audit_logs',
        ],
      },
    };
  } catch (err) {
    const status = err instanceof SupabasePersistenceError ? 503 : 500;
    return {
      status,
      body: {
        error: redactSensitiveText(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar contexto organizacional.',
        ),
      },
    };
  }
}

export async function handlePostSyncContext(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = syncSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Payload inválido para sincronização de contexto.',
      },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: parsed.data.organizationId,
    requestedUserId: parsed.data.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const snapshot = parsed.data.platformSnapshot as unknown as LivePlatformSnapshot;
  auth.context.repository.syncPlatformSnapshot?.(
    auth.context.organizationId,
    auth.context.authenticatedUserId,
    snapshot,
  );

  return {
    status: 200,
    body: {
      ok: true,
      syncedAt: Date.now(),
      organizationId: auth.context.organizationId,
      supabaseServerConfigured: getSupabaseServerConfig() !== null,
      leadCount: Array.isArray(snapshot.leads) ? snapshot.leads.length : 0,
    },
  };
}

export async function handleGetConversations(
  params: {
    organizationId?: string;
    userId?: string;
    conversationId?: string;
  },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  if (!params.organizationId) {
    return {
      status: 400,
      body: { error: 'organizationId é obrigatório.' },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: params.organizationId,
    requestedUserId: params.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const { repository, authenticatedUserId, organizationId } = auth.context;

  try {
    const conversations = await repository.listConversations(
      organizationId,
      authenticatedUserId,
    );

    if (params.conversationId) {
      const conv = await repository.getConversation(
        organizationId,
        params.conversationId,
      );
      if (!conv) {
        return {
          status: 404,
          body: { error: 'Conversa não encontrada nesta organização.' },
        };
      }
      if (
        conv.userId !== authenticatedUserId &&
        auth.context.orgContext.role !== 'owner' &&
        auth.context.orgContext.role !== 'admin'
      ) {
        return {
          status: 403,
          body: { error: 'Sem permissão para visualizar esta conversa.' },
        };
      }
      const messages = await repository.listMessages(
        organizationId,
        params.conversationId,
      );
      return {
        status: 200,
        body: { conversations, activeConversation: conv, messages },
      };
    }

    return {
      status: 200,
      body: { conversations, activeConversation: null, messages: [] },
    };
  } catch (err) {
    const status = err instanceof SupabasePersistenceError ? 503 : 500;
    return {
      status,
      body: {
        error: redactSensitiveText(
          err instanceof Error
            ? err.message
            : 'Erro ao carregar conversas.',
        ),
      },
    };
  }
}

export async function handleGetAuditLogs(
  params: {
    organizationId?: string;
    userId?: string;
  },
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  if (!params.organizationId) {
    return {
      status: 400,
      body: { error: 'organizationId é obrigatório.' },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: params.organizationId,
    requestedUserId: params.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const { repository, orgContext, authenticatedUserId, organizationId } =
    auth.context;

  try {
    const allLogs = await repository.listAuditLogs(organizationId);
    const logs =
      orgContext.role === 'owner' || orgContext.role === 'admin'
        ? allLogs
        : allLogs.filter((l) => l.actorUserId === authenticatedUserId);

    return {
      status: 200,
      body: { logs },
    };
  } catch (err) {
    const status = err instanceof SupabasePersistenceError ? 503 : 500;
    return {
      status,
      body: {
        error: redactSensitiveText(
          err instanceof Error
            ? err.message
            : 'Erro ao consultar auditoria.',
        ),
      },
    };
  }
}

export async function handlePostChat(
  rawBody: unknown,
  signalOrOptions?: AbortSignal | RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const options: RouterRuntimeOptions =
    signalOrOptions && 'aborted' in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions as RouterRuntimeOptions) || {};

  const parsed = chatSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Payload inválido para execução The One AI.',
      },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options.headers,
    requestedOrganizationId: parsed.data.organizationId,
    requestedUserId: parsed.data.userId,
    overrideMode: options.overrideAuthMode,
    jwtVerifier: options.jwtVerifier,
    repositoryFactory: options.repositoryFactory,
    fallbackTestRepo: options.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const limiter = options.rateLimiter || sharedHttpRateLimiter;
  const rate = limiter.check(
    `chat:${auth.context.organizationId}:${auth.context.authenticatedUserId}`,
  );
  if (!rate.allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      body: {
        error: `Limite temporário de pedidos excedido. Tente novamente em ${rate.retryAfterSeconds}s.`,
        code: 'HTTP_RATE_LIMIT',
      },
    };
  }

  try {
    const result = await executeOlharChat(
      {
        organizationId: auth.context.organizationId,
        userId: auth.context.authenticatedUserId,
        conversationId: parsed.data.conversationId,
        agentId: parsed.data.agentId,
        mode: parsed.data.mode,
        message: parsed.data.message,
        leadId: parsed.data.leadId,
        idempotencyKey: parsed.data.idempotencyKey,
        inputChannel: parsed.data.inputChannel,
        language: parsed.data.language,
        attachments: parsed.data.attachments,
        platformSnapshot: parsed.data.platformSnapshot as
          | LivePlatformSnapshot
          | undefined,
      },
      {
        repo: auth.context.repository,
        provider: options.provider,
        signal: options.signal,
        requireRealOpenAi: options.requireRealOpenAi,
      },
    );
    return { status: 200, body: result };
  } catch (err) {
    if (err instanceof OrchestrationError) {
      return {
        status: err.statusCode,
        body: { error: redactSensitiveText(err.message), code: err.code },
      };
    }
    if (err instanceof SupabasePersistenceError) {
      return {
        status: 503,
        body: { error: redactSensitiveText(err.message), code: err.code },
      };
    }
    const msg =
      err instanceof Error ? err.message : 'Erro interno ao processar chat.';
    return { status: 500, body: { error: redactSensitiveText(msg) } };
  }
}

export async function handlePostTranscribe(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = transcribeSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Dados de áudio inválidos para transcrição.',
      },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: parsed.data.organizationId,
    requestedUserId: parsed.data.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  if (auth.context.orgContext.role === 'viewer') {
    return {
      status: 403,
      body: {
        error:
          'Utilizadores com papel "viewer" não têm permissão para enviar comandos de voz.',
      },
    };
  }

  const limiter = options?.rateLimiter || sharedHttpRateLimiter;
  const rate = limiter.check(
    `voice:${auth.context.organizationId}:${auth.context.authenticatedUserId}`,
  );
  if (!rate.allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      body: {
        error: `Limite de pedidos de voz excedido. Tente novamente em ${rate.retryAfterSeconds}s.`,
        code: 'HTTP_RATE_LIMIT',
      },
    };
  }

  const voiceConfigured =
    process.env.OLHAR_AI_DETERMINISTIC_TEST !== 'true' &&
    getActiveServerProviderInfo().configured;

  if (!voiceConfigured) {
    return {
      status: 501,
      body: {
        error:
          'Transcrição no servidor indisponível (defina GEMINI_API_KEY ou OPENAI_API_KEY). Utilize um browser compatível com reconhecimento de voz nativo.',
        code: 'VOICE_SERVER_NOT_CONFIGURED',
      },
    };
  }

  try {
    const audioBuffer = Buffer.from(parsed.data.audioBase64, 'base64');
    const result = await transcribeAudioServer({
      audioBuffer,
      mimeType: parsed.data.mimeType,
      language: parsed.data.language,
    });
    return {
      status: 200,
      body: {
        text: result.text,
        model: result.model,
        providerOrigin: result.providerOrigin,
      },
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erro ao transcrever áudio.';
    return { status: 500, body: { error: redactSensitiveText(msg) } };
  }
}

export async function handlePostSpeak(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
): Promise<ApiResponseShape> {
  const parsed = speakSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Payload inválido para síntese de voz.',
      },
    };
  }

  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: parsed.data.organizationId,
    requestedUserId: parsed.data.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const voiceConfigured =
    process.env.OLHAR_AI_DETERMINISTIC_TEST !== 'true' &&
    getActiveServerProviderInfo().configured;

  if (!voiceConfigured) {
    return {
      status: 501,
      body: {
        error:
          'Síntese de voz no servidor indisponível (defina GEMINI_API_KEY ou OPENAI_API_KEY). A utilizar voz nativa do browser.',
        code: 'VOICE_TTS_SERVER_NOT_CONFIGURED',
      },
    };
  }

  try {
    const result = await synthesizeSpeechServer({
      text: parsed.data.text,
      voice: parsed.data.voice,
      language: parsed.data.language,
    });
    return {
      status: 200,
      body: {
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        model: result.model,
        providerOrigin: result.providerOrigin,
      },
    };
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Erro ao sintetizar voz no servidor.';
    return { status: 500, body: { error: redactSensitiveText(msg) } };
  }
}
