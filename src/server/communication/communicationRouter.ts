import { z } from 'zod';
import { AgentId, IsolatedLeadRecord } from '../../features/ai/types/ai.js';
import type {
  CommChannelType,
  CommLanguage,
  ProductScope,
} from '../../features/communication/types/communication.js';
import type { ApiResponseShape, RouterRuntimeOptions } from '../ai/httpRouter.js';
import {
  getSupabaseServerConfig,
  redactSensitiveText,
  RequestAuthContext,
  sharedHttpRateLimiter,
  verifyServerRequestAuth,
} from '../auth/authMiddleware.js';
import {
  AiCommunicationEngine,
  sharedCommunicationEngine,
} from './communicationEngine.js';
import { SupabaseCommunicationRepository } from './supabaseCommunicationRepo.js';
import { getTwilioServerCredentials } from './twilioClient.js';
import { normalizePhoneE164 } from './twilioSecurity.js';

function resolveCommRepo(
  authContext: RequestAuthContext,
  options?: RouterRuntimeOptions,
): SupabaseCommunicationRepository | null {
  if (options?.communicationRepo) return options.communicationRepo;
  if (authContext.authMode === 'supabase-auth' && authContext.userJwt) {
    const cfg = getSupabaseServerConfig();
    if (cfg) {
      return SupabaseCommunicationRepository.createForUserJwt({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        userJwt: authContext.userJwt,
      });
    }
  }
  return null;
}

const productScopeSchema = z.enum(['olhar-crm', 'redeaula-crm']).default('olhar-crm');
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
const languageSchema = z.enum(['pt-AO', 'pt-PT', 'pt-BR', 'en-US', 'en-GB']);

function parseSinceMs(period?: string): number {
  const now = Date.now();
  if (period === 'today') {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    return d.getTime();
  }
  if (period === '7d') return now - 7 * 86400 * 1000;
  if (period === '30d') return now - 30 * 86400 * 1000;
  return 0;
}

export async function handleGetCommunicationState(
  query: {
    organizationId?: string;
    userId?: string;
    productScope?: string;
    agentId?: string;
    channelType?: string;
    period?: string;
  },
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const auth = await verifyServerRequestAuth({
    headers: options?.headers,
    requestedOrganizationId: query.organizationId,
    requestedUserId: query.userId,
    overrideMode: options?.overrideAuthMode,
    jwtVerifier: options?.jwtVerifier,
    repositoryFactory: options?.repositoryFactory,
    fallbackTestRepo: options?.fallbackTestRepo,
  });

  if (!auth.ok) {
    return { status: auth.status, body: { error: auth.error, code: auth.code } };
  }

  const parsedScope = productScopeSchema.safeParse(query.productScope || 'olhar-crm');
  const productScope: ProductScope = parsedScope.success
    ? parsedScope.data
    : 'olhar-crm';

  const channelType: CommChannelType | 'all' =
    query.channelType === 'whatsapp' || query.channelType === 'voice'
      ? query.channelType
      : 'all';

  const commRepo = resolveCommRepo(auth.context, options);
  if (commRepo) {
    try {
      await commRepo.hydrateStore(engine.store, auth.context.organizationId, productScope);
    } catch (err) {
      return {
        status: 503,
        body: {
          error:
            err instanceof Error
              ? err.message
              : 'Falha ao carregar estado de comunicação do Supabase.',
        },
      };
    }
  }

  return {
    status: 200,
    body: engine.store.getStateSnapshot(auth.context.organizationId, productScope, {
      agentId: query.agentId || 'all',
      channelType,
      sinceMs: parseSinceMs(query.period),
    }),
  };
}

const configActionSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  productScope: productScopeSchema,
  kind: z
    .enum(['agent', 'budget', 'consent', 'template', 'channel', 'sync_leads'])
    .default('agent'),
  agentConfig: z
    .object({
      agentId: agentIdSchema,
      canReceiveMessages: z.boolean(),
      canSendMessages: z.boolean(),
      canReceiveCalls: z.boolean(),
      canMakeCalls: z.boolean(),
      canInitiateConversations: z.boolean(),
      canWorkAutonomously: z.boolean(),
      requiresHumanApproval: z.boolean(),
      serviceHours: z.object({
        timezone: z.string().min(1),
        start: z.string().regex(/^\d{2}:\d{2}$/),
        end: z.string().regex(/^\d{2}:\d{2}$/),
        weekdays: z.array(z.number().int().min(0).max(6)),
      }),
      dailyLimit: z.number().int().min(1).max(5000),
      language: languageSchema,
      personality: z.string().max(1000),
      department: z.string().min(1).max(120),
      assignedPhoneNumber: z.string().max(40).default(''),
    })
    .optional(),
  budgetPolicy: z
    .object({
      dailyCostLimitUsd: z.number().min(0.1).max(10000),
      dailyMessageLimit: z.number().int().min(1).max(50000),
      dailyCallLimit: z.number().int().min(1).max(5000),
      humanTransferPhoneE164: z.string().max(40).optional(),
    })
    .optional(),
  consent: z
    .object({
      id: z.string().optional(),
      leadId: z.string().nullable().optional(),
      phoneE164: z.string().min(6),
      allowWhatsapp: z.boolean(),
      allowCalls: z.boolean(),
      allowAutonomousOutreach: z.boolean(),
      optedOut: z.boolean().default(false),
      consentSource: z.string().default('crm_manual'),
    })
    .optional(),
  template: z
    .object({
      id: z.string().optional(),
      name: z.string().min(2).max(120),
      category: z.enum(['utility', 'authentication', 'marketing']).default('utility'),
      language: z.string().min(2).max(20).default('pt_PT'),
      twilioContentSid: z.string().max(80).optional(),
      bodyTemplate: z.string().min(3).max(1500),
      approvalStatus: z.enum(['pending', 'approved', 'rejected']).default('approved'),
    })
    .optional(),
  channel: z
    .object({
      id: z.string().optional(),
      channelType: z.enum(['whatsapp', 'voice']),
      provider: z.enum(['twilio', 'openai_realtime']).default('twilio'),
      displayName: z.string().min(2).max(120),
      phoneNumberE164: z.string().min(6),
      isActive: z.boolean().default(true),
    })
    .optional(),
  leads: z.array(z.record(z.string(), z.unknown())).optional(),
});

export async function handlePostCommunicationConfig(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const parsed = configActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Payload inválido para configuração de comunicação.',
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

  const orgId = auth.context.organizationId;
  const userId = auth.context.authenticatedUserId;
  const role = auth.context.orgContext.role;
  const scope = parsed.data.productScope;

  if (parsed.data.kind === 'sync_leads' && parsed.data.leads) {
    engine.syncScopedLeads(
      orgId,
      scope,
      parsed.data.leads as unknown as IsolatedLeadRecord[],
    );
    return { status: 200, body: { ok: true, count: parsed.data.leads.length } };
  }

  if (role === 'viewer') {
    return {
      status: 403,
      body: { error: 'Utilizadores "viewer" não podem alterar configurações de comunicação.' },
    };
  }

  const now = Date.now();

  if (parsed.data.kind === 'agent' && parsed.data.agentConfig) {
    const cfgDraft = {
      ...parsed.data.agentConfig,
      organizationId: orgId,
      productScope: scope,
      assignedPhoneNumber: parsed.data.agentConfig.assignedPhoneNumber
        ? normalizePhoneE164(parsed.data.agentConfig.assignedPhoneNumber)
        : '',
      updatedAt: now,
    };
    const commRepo = resolveCommRepo(auth.context, options);
    if (commRepo) {
      try {
        await commRepo.persistAgentConfig(cfgDraft);
      } catch (err) {
        return {
          status: 503,
          body: {
            error:
              err instanceof Error
                ? err.message
                : 'Erro ao gravar configuração do agente no Supabase.',
          },
        };
      }
    }
    const cfg = engine.store.upsertAgentConfig(cfgDraft);
    engine.store.appendAuditLog({
      id: `caud-${now}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: orgId,
      productScope: scope,
      actorType: 'user',
      actorId: userId,
      agentId: cfg.agentId,
      action: 'communication.agent_config.update',
      channelType: 'crm',
      decision: 'allowed',
      reason: `Permissões e perfil atualizados para ${cfg.agentId}`,
      resourceType: 'agent_communication_config',
      createdAt: now,
    });
    return { status: 200, body: { ok: true, agentConfig: cfg } };
  }

  if (parsed.data.kind === 'budget' && parsed.data.budgetPolicy) {
    const policyDraft = {
      organizationId: orgId,
      productScope: scope,
      dailyCostLimitUsd: parsed.data.budgetPolicy.dailyCostLimitUsd,
      dailyMessageLimit: parsed.data.budgetPolicy.dailyMessageLimit,
      dailyCallLimit: parsed.data.budgetPolicy.dailyCallLimit,
      humanTransferPhoneE164: parsed.data.budgetPolicy.humanTransferPhoneE164
        ? normalizePhoneE164(parsed.data.budgetPolicy.humanTransferPhoneE164)
        : undefined,
    };
    const commRepo = resolveCommRepo(auth.context, options);
    if (commRepo) {
      try {
        await commRepo.persistBudgetPolicy(policyDraft);
      } catch (err) {
        return {
          status: 503,
          body: {
            error:
              err instanceof Error
                ? err.message
                : 'Erro ao gravar orçamento diário no Supabase.',
          },
        };
      }
    }
    const policy = engine.store.setBudgetPolicy(policyDraft);
    return { status: 200, body: { ok: true, budgetPolicy: policy } };
  }

  if (parsed.data.kind === 'consent' && parsed.data.consent) {
    const c = parsed.data.consent;
    const saved = engine.store.upsertConsent({
      id: c.id || `cns-${now}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: orgId,
      productScope: scope,
      leadId: c.leadId ?? null,
      phoneE164: normalizePhoneE164(c.phoneE164),
      allowWhatsapp: c.optedOut ? false : c.allowWhatsapp,
      allowCalls: c.optedOut ? false : c.allowCalls,
      allowAutonomousOutreach: c.optedOut ? false : c.allowAutonomousOutreach,
      optedOut: c.optedOut,
      consentSource: c.consentSource,
      lastInboundWhatsappAt: null,
      whatsappWindowExpiresAt: null,
      createdAt: now,
      updatedAt: now,
    });
    return { status: 200, body: { ok: true, consent: saved } };
  }

  if (parsed.data.kind === 'template' && parsed.data.template) {
    const t = parsed.data.template;
    const vars = Array.from(
      new Set(
        Array.from(t.bodyTemplate.matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g)).map(
          (m) => m[1],
        ),
      ),
    );
    const saved = engine.store.upsertTemplate({
      id: t.id || `tpl-${now}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: orgId,
      productScope: scope,
      name: t.name,
      category: t.category,
      language: t.language,
      twilioContentSid: t.twilioContentSid,
      bodyTemplate: t.bodyTemplate,
      variables: vars,
      approvalStatus: t.approvalStatus,
      createdAt: now,
    });
    return { status: 200, body: { ok: true, template: saved } };
  }

  if (parsed.data.kind === 'channel' && parsed.data.channel) {
    const ch = parsed.data.channel;
    const creds = getTwilioServerCredentials();
    const saved = engine.store.upsertChannel({
      id: ch.id || `chn-${now}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: orgId,
      productScope: scope,
      channelType: ch.channelType,
      provider: ch.provider,
      displayName: ch.displayName,
      phoneNumberE164: normalizePhoneE164(ch.phoneNumberE164),
      isActive: ch.isActive,
      hasServerCredentials: Boolean(creds),
      updatedAt: now,
    });
    return { status: 200, body: { ok: true, channel: saved } };
  }

  return {
    status: 400,
    body: { error: 'Dados insuficientes para o tipo de configuração selecionado.' },
  };
}

const sendActionSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  productScope: productScopeSchema,
  operation: z
    .enum(['whatsapp', 'call', 'approve_message', 'complete_conversation'])
    .default('whatsapp'),
  agentId: agentIdSchema.default('olhar-support'),
  toPhone: z.string().optional(),
  body: z.string().max(4000).optional(),
  templateId: z.string().optional(),
  templateVariables: z.record(z.string(), z.string()).optional(),
  conversationId: z.string().optional(),
  leadId: z.string().nullable().optional(),
  contactName: z.string().optional(),
  senderType: z.enum(['ai_agent', 'human_staff']).optional(),
  alreadyApproved: z.boolean().optional(),
  messageId: z.string().optional(),
  approved: z.boolean().optional(),
  objective: z.string().max(500).optional(),
});

export async function handlePostCommunicationSend(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const parsed = sendActionSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ||
          'Payload inválido para envio de comunicação.',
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
      body: { error: 'Utilizadores "viewer" não têm permissão para enviar mensagens ou chamadas.' },
    };
  }

  const limiter = options?.rateLimiter || sharedHttpRateLimiter;
  const rate = limiter.check(
    `comm:${auth.context.organizationId}:${auth.context.authenticatedUserId}`,
  );
  if (!rate.allowed) {
    return {
      status: 429,
      headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      body: {
        error: `Limite temporário excedido. Tente novamente em ${rate.retryAfterSeconds}s.`,
      },
    };
  }

  const orgId = auth.context.organizationId;
  const userId = auth.context.authenticatedUserId;
  const scope = parsed.data.productScope;
  const d = parsed.data;

  if (d.operation === 'approve_message' && d.messageId) {
    const res = await engine.approveOrRejectPendingMessage({
      organizationId: orgId,
      productScope: scope,
      messageId: d.messageId,
      userId,
      approved: d.approved !== false,
    });
    return { status: res.status, body: res };
  }

  if (d.operation === 'complete_conversation' && d.conversationId) {
    const conv = engine.store.getConversationById(orgId, scope, d.conversationId);
    if (!conv) {
      return { status: 404, body: { error: 'Conversa não encontrada.' } };
    }
    const updated = engine.store.saveConversation({
      ...conv,
      status: 'completed',
      unreadCount: 0,
      updatedAt: Date.now(),
    });
    return { status: 200, body: { ok: true, conversation: updated } };
  }

  if (d.operation === 'call') {
    if (!d.toPhone) {
      return { status: 400, body: { error: 'Informe o número de destino para a chamada.' } };
    }
    const res = await engine.initiateOutboundCall({
      organizationId: orgId,
      productScope: scope,
      userId,
      agentId: d.agentId as AgentId,
      toPhoneRaw: d.toPhone,
      objective: d.objective,
      leadId: d.leadId,
      operationMode: 'manual',
      alreadyApproved: d.alreadyApproved,
    });
    return { status: res.status, body: res };
  }

  if (!d.toPhone) {
    return { status: 400, body: { error: 'Informe o número WhatsApp de destino.' } };
  }

  const res = await engine.sendManualWhatsappMessage({
    organizationId: orgId,
    productScope: scope,
    userId,
    agentId: d.agentId as AgentId,
    toPhoneRaw: d.toPhone,
    body: d.body,
    templateId: d.templateId,
    templateVariables: d.templateVariables,
    conversationId: d.conversationId,
    leadId: d.leadId,
    contactName: d.contactName,
    senderType: d.senderType,
    alreadyApproved: d.alreadyApproved,
  });

  return { status: res.status, body: res };
}

const autonomousSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  productScope: productScopeSchema,
  action: z.enum(['start', 'pause', 'resume', 'stop']).default('start'),
  agentId: agentIdSchema.optional(),
  channel: z.enum(['whatsapp', 'voice']).optional(),
  objective: z.string().max(400).optional(),
  leadIds: z.array(z.string()).optional(),
  templateId: z.string().optional(),
  missionId: z.string().optional(),
});

export async function handlePostCommunicationAutonomous(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const parsed = autonomousSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message || 'Payload autónomo inválido.' },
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
      body: { error: 'Utilizadores "viewer" não podem iniciar missões autónomas.' },
    };
  }

  const orgId = auth.context.organizationId;
  const userId = auth.context.authenticatedUserId;
  const d = parsed.data;

  if (d.action !== 'start') {
    if (!d.missionId) {
      return { status: 400, body: { error: 'missionId é obrigatório.' } };
    }
    const updated = engine.controlAutonomousMission({
      organizationId: orgId,
      productScope: d.productScope,
      missionId: d.missionId,
      action: d.action,
      userId,
    });
    if (!updated) {
      return { status: 404, body: { error: 'Missão autónoma não encontrada.' } };
    }
    return { status: 200, body: { ok: true, mission: updated } };
  }

  if (!d.agentId || !d.objective?.trim()) {
    return {
      status: 400,
      body: { error: 'Selecione o agente e defina o objetivo da missão autónoma.' },
    };
  }

  const res = await engine.startAutonomousMission({
    organizationId: orgId,
    productScope: d.productScope,
    userId,
    agentId: d.agentId,
    channel: d.channel || 'whatsapp',
    objective: d.objective.trim(),
    leadIds: d.leadIds,
    templateId: d.templateId,
  });

  return { status: res.status, body: res };
}

const handoffSchema = z.object({
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  productScope: productScopeSchema,
  operation: z
    .enum(['transfer_conversation', 'transfer_call', 'resolve_handoff'])
    .default('transfer_conversation'),
  conversationId: z.string().optional(),
  callId: z.string().optional(),
  handoffId: z.string().optional(),
  fromAgentId: agentIdSchema.default('olhar-support'),
  toUserId: z.string().nullable().optional(),
  reason: z.string().min(2).max(500).default('Transferência solicitada no CRM'),
  handoffStatus: z.enum(['accepted', 'resolved']).optional(),
});

export async function handlePostCommunicationHandoff(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const parsed = handoffSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message || 'Payload de transferência inválido.' },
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

  const orgId = auth.context.organizationId;
  const d = parsed.data;

  if (d.operation === 'transfer_call' && d.callId) {
    const res = await engine.transferCallToHuman({
      organizationId: orgId,
      productScope: d.productScope,
      callId: d.callId,
      toUserId: d.toUserId,
      reason: d.reason,
    });
    if (!res.ok) {
      return { status: 404, body: { error: 'Chamada não encontrada.' } };
    }
    return { status: 200, body: res };
  }

  if (d.operation === 'resolve_handoff' && d.handoffId) {
    const list = engine.store.listHandoffs(orgId, d.productScope);
    const existing = list.find((h) => h.id === d.handoffId);
    if (!existing) {
      return { status: 404, body: { error: 'Transferência não encontrada.' } };
    }
    const nextStatus = d.handoffStatus || 'resolved';
    const updated = engine.store.saveHandoff({
      ...existing,
      status: nextStatus,
      toUserId: existing.toUserId || auth.context.authenticatedUserId,
      resolvedAt: nextStatus === 'resolved' ? Date.now() : null,
    });
    if (nextStatus === 'resolved') {
      const conv = engine.store.getConversationById(
        orgId,
        d.productScope,
        existing.conversationId,
      );
      if (conv) {
        engine.store.saveConversation({
          ...conv,
          status: 'completed',
          updatedAt: Date.now(),
        });
      }
    }
    return { status: 200, body: { ok: true, handoff: updated } };
  }

  if (!d.conversationId) {
    return { status: 400, body: { error: 'conversationId é obrigatório.' } };
  }

  const handoff = await engine.createHumanHandoff({
    organizationId: orgId,
    productScope: d.productScope,
    conversationId: d.conversationId,
    fromAgentId: d.fromAgentId,
    toUserId: d.toUserId,
    triggerReason: d.reason,
  });

  return { status: 200, body: { ok: true, handoff } };
}

export async function handlePostCommunicationUnifiedAction(
  rawBody: unknown,
  options?: RouterRuntimeOptions,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const payload =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as Record<string, unknown>)
      : {};
  const actionType = typeof payload.actionType === 'string' ? payload.actionType : '';

  let result: ApiResponseShape;
  if (actionType === 'config') {
    result = await handlePostCommunicationConfig(payload, options, engine);
  } else if (actionType === 'send') {
    result = await handlePostCommunicationSend(payload, options, engine);
  } else if (actionType === 'autonomous') {
    result = await handlePostCommunicationAutonomous(payload, options, engine);
  } else if (actionType === 'handoff') {
    result = await handlePostCommunicationHandoff(payload, options, engine);
  } else {
    return {
      status: 400,
      body: {
        error:
          'actionType inválido (use config, send, autonomous ou handoff).',
      },
    };
  }

  if (result.status >= 200 && result.status < 300) {
    const auth = await verifyServerRequestAuth({
      headers: options?.headers,
      requestedOrganizationId:
        typeof payload.organizationId === 'string' ? payload.organizationId : undefined,
      requestedUserId:
        typeof payload.userId === 'string' ? payload.userId : undefined,
      overrideMode: options?.overrideAuthMode,
      jwtVerifier: options?.jwtVerifier,
      repositoryFactory: options?.repositoryFactory,
      fallbackTestRepo: options?.fallbackTestRepo,
    });
    if (auth.ok) {
      const commRepo = resolveCommRepo(auth.context, options);
      const parsedScope = productScopeSchema.safeParse(payload.productScope || 'olhar-crm');
      const scope: ProductScope = parsedScope.success ? parsedScope.data : 'olhar-crm';
      if (commRepo) {
        try {
          await commRepo.syncSnapshotToDb(engine.store, auth.context.organizationId, scope);
        } catch (err) {
          return {
            status: 503,
            body: {
              error:
                err instanceof Error
                  ? err.message
                  : 'Alteração executada, mas falhou ao gravar no Supabase.',
            },
          };
        }
      }
    }
  }

  return result;
}

export async function handleTwilioWhatsappWebhookHttp(
  rawBody: unknown,
  fullUrl: string,
  headers?: Record<string, string | string[] | undefined>,
  query?: Record<string, string | string[] | undefined>,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const sigRaw =
    headers?.['x-twilio-signature'] ?? headers?.['X-Twilio-Signature'];
  const signatureHeader = Array.isArray(sigRaw) ? sigRaw[0] : sigRaw;
  const bodyObj =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as Record<string, string | undefined>)
      : {};

  const orgId =
    typeof query?.organizationId === 'string'
      ? query.organizationId
      : bodyObj.organizationId;
  const scopeRaw =
    typeof query?.productScope === 'string'
      ? query.productScope
      : bodyObj.productScope;
  const productScope: ProductScope | undefined =
    scopeRaw === 'redeaula-crm' ? 'redeaula-crm' : scopeRaw === 'olhar-crm' ? 'olhar-crm' : undefined;

  try {
    const result = await engine.handleInboundWhatsappWebhook({
      body: bodyObj,
      fullUrl,
      signatureHeader,
      organizationId: orgId,
      productScope,
    });

    if (!result.ok) {
      return {
        status: result.status,
        body: { error: result.error },
      };
    }

    return {
      status: 200,
      headers: { 'Content-Type': 'text/xml; charset=utf-8' },
      body: result,
      rawBody: '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
    };
  } catch (err) {
    return {
      status: 500,
      body: {
        error: redactSensitiveText(
          err instanceof Error ? err.message : 'Erro interno no webhook WhatsApp.',
        ),
      },
    };
  }
}

export async function handleTwilioVoiceWebhookHttp(
  rawBody: unknown,
  fullUrl: string,
  publicBaseUrl: string,
  headers?: Record<string, string | string[] | undefined>,
  query?: Record<string, string | string[] | undefined>,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): Promise<ApiResponseShape> {
  const sigRaw =
    headers?.['x-twilio-signature'] ?? headers?.['X-Twilio-Signature'];
  const signatureHeader = Array.isArray(sigRaw) ? sigRaw[0] : sigRaw;
  const bodyObj =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as Record<string, string | undefined>)
      : {};

  const orgId =
    typeof query?.organizationId === 'string'
      ? query.organizationId
      : bodyObj.organizationId;
  const scopeRaw =
    typeof query?.productScope === 'string'
      ? query.productScope
      : bodyObj.productScope;
  const productScope: ProductScope | undefined =
    scopeRaw === 'redeaula-crm' ? 'redeaula-crm' : scopeRaw === 'olhar-crm' ? 'olhar-crm' : undefined;

  const res = await engine.handleInboundVoiceWebhook({
    body: bodyObj,
    fullUrl,
    publicBaseUrl,
    signatureHeader,
    organizationId: orgId,
    productScope,
  });

  return {
    status: res.status,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    body: { ok: res.ok, error: res.error, callId: res.call?.id },
    rawBody: res.twiml,
  };
}

export async function handleTwilioVoiceTurnWebhookHttp(
  rawBody: unknown,
  publicBaseUrl: string,
  query?: Record<string, string | string[] | undefined>,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
  headers?: Record<string, string | string[] | undefined>,
  fullUrl?: string,
  enforceSignature?: boolean,
): Promise<ApiResponseShape> {
  const sigRaw =
    headers?.['x-twilio-signature'] ?? headers?.['X-Twilio-Signature'];
  const signatureHeader = Array.isArray(sigRaw) ? sigRaw[0] : sigRaw;
  const bodyObj =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as Record<string, string | undefined>)
      : {};
  const callId =
    (typeof query?.callId === 'string' ? query.callId : undefined) ||
    bodyObj.CallSid ||
    '';
  const speechResult = bodyObj.SpeechResult || bodyObj.UnstableSpeechResult || '';

  const res = await engine.handleVoiceGatherTurn({
    callId,
    speechResult,
    publicBaseUrl,
    fullUrl: fullUrl || `${publicBaseUrl}/api/communication/webhooks/twilio-voice-turn`,
    signatureHeader,
    bodyParams: bodyObj,
    enforceSignature,
  });

  return {
    status: res.status,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
    body: { ok: res.ok, error: res.error, callId: res.call?.id },
    rawBody: res.twiml,
  };
}

export async function handleTwilioVoiceStatusWebhookHttp(
  rawBody: unknown,
  query?: Record<string, string | string[] | undefined>,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
  headers?: Record<string, string | string[] | undefined>,
  fullUrl?: string,
  enforceSignature?: boolean,
): Promise<ApiResponseShape> {
  const sigRaw =
    headers?.['x-twilio-signature'] ?? headers?.['X-Twilio-Signature'];
  const signatureHeader = Array.isArray(sigRaw) ? sigRaw[0] : sigRaw;
  const bodyObj =
    rawBody && typeof rawBody === 'object'
      ? (rawBody as Record<string, string | undefined>)
      : {};
  const callIdOrSid =
    (typeof query?.callId === 'string' ? query.callId : undefined) ||
    bodyObj.CallSid ||
    '';
  const durationSeconds = Number(bodyObj.CallDuration || bodyObj.Duration || 0);

  const res = await engine.handleVoiceStatusCallback({
    callIdOrSid,
    callStatus: bodyObj.CallStatus || 'completed',
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
    fullUrl: fullUrl || '',
    signatureHeader,
    bodyParams: bodyObj,
    enforceSignature,
  });

  return {
    status: res.status || (res.ok ? 200 : 404),
    body: res,
  };
}
