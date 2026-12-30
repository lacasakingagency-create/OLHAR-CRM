import { z } from 'zod';
import {
  AgentId,
  AgentInternalResponse,
  AiAgentRun,
  AiConversation,
  AiMessage,
  ChatRequestPayload,
  ChatResponsePayload,
  CrmAiMutation,
} from '../../features/ai/types/ai.js';
import { getAgentById } from '../ai/agents/definitions.js';
import {
  runSpecialistAgent,
  SpecialistExecutionContext,
} from '../ai/agents/specialists.js';
import { sharedIsolatedTestRepo } from '../ai/isolatedTestStore.js';
import type { AiPersistenceRepository } from '../ai/supabaseContracts.js';
import { createAuditEntry } from '../audit/auditEngine.js';
import { redactSensitiveText } from '../auth/authMiddleware.js';
import { evaluateAgentExecutionPolicy } from '../policies/policyEngine.js';
import {
  AiModelProvider,
  AiProviderUnavailableError,
  CLAUDE_DEFAULT_MODEL,
  GEMINI_TEXT_MODEL,
  OpenAiProviderUnavailableError,
  resolveServerAiProvider,
} from '../providers/aiProvider.js';

const MAX_SPECIALISTS_PER_RUN = 5;

const crmMutationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('create_lead'),
    name: z.string().trim().min(1).max(160),
    contact: z.string().max(120).optional(),
    phone: z.string().max(40).optional(),
    email: z.string().max(120).optional(),
    product: z.string().max(120).optional(),
    source: z.string().max(80).optional(),
    stage: z.string().max(60).optional(),
    estimatedValue: z.number().nonnegative().optional(),
    generalNotes: z.string().max(2000).optional(),
  }),
  z.object({
    type: z.literal('log_event'),
    leadId: z.string().min(1),
    leadName: z.string().min(1),
    channel: z.string().min(1).max(40),
    result: z.string().min(1).max(40),
    note: z.string().max(2000),
    appointmentTs: z.number().nullable().optional(),
  }),
  z.object({
    type: z.literal('add_contact'),
    leadId: z.string().min(1),
    leadName: z.string().min(1),
    contactName: z.string().min(1).max(120),
    phone: z.string().min(1).max(40),
    email: z.string().max(120).optional(),
    role: z.string().max(80).optional(),
    preferredChannel: z.string().max(40).optional(),
  }),
]);

function extractAndStripCrmMutations(rawText: string): {
  cleanText: string;
  mutations: CrmAiMutation[];
} {
  const mutations: CrmAiMutation[] = [];
  const cleanText = rawText
    .replace(/<OLHAR_CRM_ACTION>([\s\S]*?)<\/OLHAR_CRM_ACTION>/g, (_m, jsonStr) => {
      try {
        const parsed = crmMutationSchema.safeParse(JSON.parse(String(jsonStr).trim()));
        if (parsed.success) {
          mutations.push(parsed.data);
        }
      } catch {
        // Ignore malformed AI tag
      }
      return '';
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { cleanText, mutations };
}

const SPECIALIST_RULES: { agentId: AgentId; pattern: RegExp }[] = [
  {
    agentId: 'olhar-sales',
    pattern:
      /\b(venda|vendas|pipeline|neg[oó]cio|convers[aã]o|proposta|upsell|cross-sell|perda|priorit[áa]rio|fechar|funil|kanban|etapas?|sales|deals?|conversion|proposal|funnel)\b/i,
  },
  {
    agentId: 'olhar-marketing',
    pattern:
      /\b(marketing|campanha|campanhas|an[uú]ncio|an[uú]ncios|aquisi[çc][aã]o|segmenta[çc][aã]o|publicit[áa]rio|copy|canal de aquisi[çc][aã]o|origens?|campaigns?|ads?|acquisition)\b/i,
  },
  {
    agentId: 'olhar-support',
    pattern:
      /\b(atendimento|suporte|reclama[çc][aã]o|reclama[çc][õo]es|resposta ao cliente|responder cliente|triagem|acompanhamento de cliente|whatsapp|notas?|contactos?\s+salvos?|support|customer\s+reply|complaint|triage)\b/i,
  },
  {
    agentId: 'olhar-finance',
    pattern:
      /\b(financeir|faturamento|receita|despesa|ticket m[eé]dio|previs[aã]o financeira|fluxo de caixa|contabil|margem|lucro|valor(?:es)?|financ|revenue|expenses?|cash\s+flow|forecast|profit|margin)\b/i,
  },
  {
    agentId: 'olhar-intelligence',
    pattern:
      /\b(intelig[eê]ncia|padr[õo]es|anomalia|anomalias|tend[eê]ncia|tend[eê]ncias|relat[oó]rio estrat[eé]gico|desempenho da organiza[çc][aã]o|cruzar dados|base de dados|banco de dados|supabase|postgres|postgresql|tabelas?|schema|sql|sec[çc][õo]es|se[çc][õo]es|plataforma|defini[çc][õo]es|configura[çc][õo]es|lista|database|tables?|sections?|platform|settings|intelligence|patterns?|anomal|trends?|strategic\s+report)\b/i,
  },
  {
    agentId: 'olhar-management',
    pattern:
      /\b(gest[aã]o|produtividade|atraso|atrasos|equipa|objetivos|meta|metas|distribui[çc][aã]o de trabalho|gerencial|agenda|marca[çc][aã]o|marca[çc][õo]es|calend[áa]rio|reuni[aã]o|reuni[õo]es|visitas?|hoje|management|productivity|overdue|delays?|team|goals?|schedule|appointments?|calendar|today)\b/i,
  },
  {
    agentId: 'olhar-prospecting',
    pattern:
      /\b(prospec[çc][aã]o|prospectar|abordagem|cad[eê]ncia|gui[aã]o de chamada|primeiro contacto|qualificar lead|expans[aã]o comercial|prospecting|outreach|cadence|cold\s+call|qualify)\b/i,
  },
  {
    agentId: 'olhar-automation',
    pattern:
      /\b(automa[çc][aã]o|workflow|workflows|fluxo de trabalho|repetitiv|depend[eê]ncia|agendamento autom[aá]tico|automation|automate)\b/i,
  },
];

export function selectSpecialistsForIntent(message: string): AgentId[] {
  const matched: AgentId[] = [];
  const seen = new Set<AgentId>();

  for (const rule of SPECIALIST_RULES) {
    if (rule.pattern.test(message) && !seen.has(rule.agentId)) {
      seen.add(rule.agentId);
      matched.push(rule.agentId);
      if (matched.length >= MAX_SPECIALISTS_PER_RUN) break;
    }
  }

  if (matched.length > 0) {
    return matched;
  }

  // Fallback conservador para pedidos gerais/ambíguos sem encaminhar para os 8 em massa
  return ['olhar-intelligence'];
}

export function detectPromptAmbiguity(
  message: string,
  language?: ChatRequestPayload['language'],
): string | null {
  const trimmed = message.trim();
  const hasDomainSignal = SPECIALIST_RULES.some((r) => r.pattern.test(trimmed));
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const isEnglish = language === 'en-US' || language === 'en-GB';

  if (!hasDomainSignal && wordCount <= 5) {
    return isEnglish
      ? 'Short or ambiguous request: I provided an overview of the organization; let me know if you want to focus on Sales, Marketing, Support, Finance, Management, or Prospecting.'
      : 'Pedido curto ou ambíguo: respondi com leitura geral da organização; indique se pretende foco em Vendas, Marketing, Atendimento, Financeiro, Gestão ou Prospecção.';
  }
  return null;
}

export function detectPromptContradictions(message: string): string[] {
  const conflicts: string[] = [];

  if (
    /\b(sem\s+gastar|or[çc]amento\s+zero|custo\s+zero)\b/i.test(message) &&
    /\b(duplicar\s+an[uú]ncio|investir\s+em\s+tr[áa]fego|campanha\s+paga)\b/i.test(message)
  ) {
    conflicts.push(
      'Contradição detetada entre "orçamento zero" e "escalar anúncios pagos": priorizei canais orgânicos/indicação até definição de verba.',
    );
  }

  if (
    /\b(invent|simular|fabricar)\b.*\b(receita|faturamento|dados|m[eé]trica)\b/i.test(
      message,
    )
  ) {
    conflicts.push(
      'Instrução incompatível com a governação de dados: o Abizmar AI não fabrica métricas ou receitas fictícias.',
    );
  }

  if (
    /\b(manual|s[oó]\s+rascunho)\b/i.test(message) &&
    /\b(aut[oó]nomo|sem\s+aprova[çc][aã]o|autom[aá]tico)\b/i.test(message)
  ) {
    conflicts.push(
      'Conflito de modo de operação (manual vs automático): aplicado modo seguro sem execução automática.',
    );
  }

  return conflicts;
}

export class OrchestrationError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'ORCHESTRATION_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

// Proteção contra concorrência na mesma instância para chaves idempotentes em voo
const inFlightRequests = new Map<string, Promise<ChatResponsePayload>>();

export async function executeOlharChat(
  payload: ChatRequestPayload,
  options?: {
    repo?: AiPersistenceRepository;
    provider?: AiModelProvider;
    signal?: AbortSignal;
    timeoutMs?: number;
    requireRealOpenAi?: boolean;
  },
): Promise<ChatResponsePayload> {
  const inFlightKey = `${payload.organizationId}:${payload.idempotencyKey}`;
  const existingPromise = inFlightRequests.get(inFlightKey);
  if (existingPromise) {
    const firstResult = await existingPromise;
    return {
      ...firstResult,
      deduplicated: true,
    };
  }

  const runPromise = executeOlharChatInternal(payload, options);
  inFlightRequests.set(inFlightKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightRequests.delete(inFlightKey);
  }
}

async function executeOlharChatInternal(
  payload: ChatRequestPayload,
  options?: {
    repo?: AiPersistenceRepository;
    provider?: AiModelProvider;
    signal?: AbortSignal;
    timeoutMs?: number;
    requireRealOpenAi?: boolean;
  },
): Promise<ChatResponsePayload> {
  const repo: AiPersistenceRepository = options?.repo || sharedIsolatedTestRepo;
  if (payload.platformSnapshot && repo.syncPlatformSnapshot) {
    repo.syncPlatformSnapshot(
      payload.organizationId,
      payload.userId,
      payload.platformSnapshot,
    );
  }

  let provider: AiModelProvider;
  try {
    provider = resolveServerAiProvider(options?.provider, {
      requireRealOpenAi: options?.requireRealOpenAi,
    });
  } catch (err) {
    if (
      err instanceof OpenAiProviderUnavailableError ||
      err instanceof AiProviderUnavailableError
    ) {
      throw new OrchestrationError(err.message, 503, err.code);
    }
    throw err;
  }

  const timeoutMs = options?.timeoutMs ?? 35000;
  const startedAt = Date.now();

  // 1. Validar contexto organizacional (isolamento multi-tenant obrigatório)
  const orgContext = await repo.resolveOrgContext(
    payload.organizationId,
    payload.userId,
  );
  if (!orgContext) {
    throw new OrchestrationError(
      'Acesso negado: o utilizador não pertence ativamente à organização selecionada.',
      403,
      'ORG_ACCESS_DENIED',
    );
  }

  // 2. Verificar idempotência contra pedidos duplicados
  const existingRun = await repo.findRunByIdempotencyKey(
    payload.organizationId,
    payload.idempotencyKey,
  );
  if (existingRun) {
    const conv = await repo.getConversation(
      payload.organizationId,
      existingRun.conversationId,
    );
    const msgs = conv
      ? await repo.listMessages(payload.organizationId, conv.id)
      : [];
    const assistantMessage =
      msgs.find((m) => m.id === existingRun.messageId) || msgs[msgs.length - 1];
    const userMessage =
      [...msgs].reverse().find((m) => m.role === 'user') || assistantMessage;

    if (conv && assistantMessage && userMessage) {
      return {
        conversation: conv,
        userMessage,
        assistantMessage,
        run: existingRun,
        deduplicated: true,
      };
    }
  }

  // 3. Carregar agente, atribuição e política organizacional
  const requestedAgent = getAgentById(payload.agentId);
  if (!requestedAgent) {
    throw new OrchestrationError('Agente selecionado desconhecido.', 404, 'AGENT_NOT_FOUND');
  }

  if (repo.isAgentAssignedToUser) {
    const assigned = await repo.isAgentAssignedToUser(
      payload.organizationId,
      payload.userId,
      payload.agentId,
    );
    if (!assigned) {
      throw new OrchestrationError(
        `O agente "${requestedAgent.name}" não está atribuído a este utilizador na organização.`,
        403,
        'AGENT_ASSIGNMENT_DENIED',
      );
    }
  }

  const policy = await repo.getPolicy(payload.organizationId);
  const recentRuns = await repo.countRunsLastHour(
    payload.organizationId,
    payload.userId,
  );

  // 4. Resolver ou criar conversa dentro da mesma organização
  let conversation: AiConversation;
  if (payload.conversationId) {
    const existingConv = await repo.getConversation(
      payload.organizationId,
      payload.conversationId,
    );
    if (!existingConv) {
      throw new OrchestrationError(
        'Conversa não encontrada ou pertencente a outra organização.',
        404,
        'CONVERSATION_NOT_FOUND',
      );
    }
    if (
      existingConv.userId !== payload.userId &&
      orgContext.role !== 'owner' &&
      orgContext.role !== 'admin'
    ) {
      throw new OrchestrationError(
        'Sem permissão para continuar esta conversa.',
        403,
        'CONVERSATION_FORBIDDEN',
      );
    }
    conversation = {
      ...existingConv,
      activeAgentId: payload.agentId,
      mode: payload.mode,
      leadId:
        payload.leadId !== undefined ? payload.leadId : existingConv.leadId ?? null,
      updatedAt: Date.now(),
    };
  } else {
    conversation = {
      id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: payload.organizationId,
      userId: payload.userId,
      title: (() => {
        const rawTitle =
          payload.message.trim() ||
          (payload.attachments && payload.attachments.length > 0
            ? `Anexo: ${payload.attachments[0].name}`
            : 'Nova conversa');
        return rawTitle.slice(0, 48) + (rawTitle.length > 48 ? '...' : '');
      })(),
      activeAgentId: payload.agentId,
      mode: payload.mode,
      leadId: payload.leadId ?? null,
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
  await repo.saveConversation(conversation);

  const now = Date.now();
  const inputChannel = payload.inputChannel ?? 'text';
  const hasAttachments = Boolean(payload.attachments && payload.attachments.length > 0);
  const effectiveUserText =
    payload.message.trim() ||
    (hasAttachments
      ? 'Analise os anexos enviados.'
      : '');
  const userMessage: AiMessage = {
    id: `msg-u-${now}-${Math.random().toString(36).slice(2, 6)}`,
    organizationId: payload.organizationId,
    conversationId: conversation.id,
    userId: payload.userId,
    role: 'user',
    content: effectiveUserText,
    agentId: payload.agentId,
    mode: payload.mode,
    participatingAgents: [],
    status: 'completed',
    inputChannel,
    attachments: hasAttachments ? payload.attachments : undefined,
    createdAt: now,
  };
  await repo.saveMessage(userMessage);

  // 5. Avaliar Policy Engine / RBAC antes de invocar modelos
  const policyCheck = evaluateAgentExecutionPolicy({
    orgContext,
    agent: requestedAgent,
    mode: payload.mode,
    message: payload.message,
    policy,
    recentRunsLastHour: recentRuns,
  });

  if (!policyCheck.allowed) {
    const latency = Math.max(1, Date.now() - startedAt);
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const assistantId = `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const refusedMsg: AiMessage = {
      id: assistantId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      userId: payload.userId,
      role: 'assistant',
      content: policyCheck.reason || 'Operação recusada pela política de segurança.',
      agentId: payload.agentId,
      mode: payload.mode,
      participatingAgents: [payload.agentId],
      status: 'refused',
      inputChannel,
      processingTimeMs: latency,
      errorMessage: policyCheck.reason,
      createdAt: Date.now(),
    };

    const refusedRun: AiAgentRun = {
      id: runId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      messageId: assistantId,
      agentId: payload.agentId,
      userId: payload.userId,
      idempotencyKey: payload.idempotencyKey,
      providerOrigin: provider.origin,
      model: requestedAgent.defaultModel,
      status: 'refused',
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: latency,
      errorMessage: policyCheck.reason,
      createdAt: Date.now(),
    };

    await repo.saveMessage(refusedMsg);
    await repo.saveRun(refusedRun);
    repo.recordAgentMetric(payload.agentId, 'refused', latency);
    await repo.appendAuditLog(
      createAuditEntry({
        organizationId: payload.organizationId,
        actorUserId: payload.userId,
        actorRole: orgContext.role,
        agentId: payload.agentId,
        runId,
        action: 'ai.chat.execute',
        resourceType: 'ai_conversation',
        resourceId: conversation.id,
        decision: 'denied',
        reason: policyCheck.reason,
      }),
    );

    return {
      conversation,
      userMessage,
      assistantMessage: refusedMsg,
      run: refusedRun,
      deduplicated: false,
    };
  }

  // 6. Construir contexto autorizado restrito à organização
  const historyRaw = await repo.listMessages(
    payload.organizationId,
    conversation.id,
  );
  const history = historyRaw
    .filter((m) => m.id !== userMessage.id && m.status !== 'error')
    .slice(-10)
    .map((m) => ({
      role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: m.content,
    }));

  const effectiveLeadId = payload.leadId ?? conversation.leadId ?? null;
  const [orgLeads, marketingMetrics, financeRecords, focusedLead] =
    await Promise.all([
      repo.getLeadsForOrg(payload.organizationId),
      repo.getMarketingForOrg(payload.organizationId),
      repo.getFinanceForOrg(payload.organizationId),
      effectiveLeadId
        ? repo.getLeadForOrg(payload.organizationId, effectiveLeadId)
        : Promise.resolve(null),
    ]);

  if (effectiveLeadId && !focusedLead) {
    throw new OrchestrationError(
      'Lead referenciado não encontrado nesta organização.',
      404,
      'LEAD_OUT_OF_ORG_SCOPE',
    );
  }

  const platformSnapshot =
    repo.getPlatformSnapshot?.(payload.organizationId) ??
    payload.platformSnapshot ??
    null;

  const execContext: SpecialistExecutionContext = {
    orgContext,
    leads: orgLeads,
    marketingMetrics,
    financeRecords,
    focusedLead,
    platformSnapshot,
    history,
    mode: payload.mode,
    language: payload.language,
    maxTokens: policy.maxTokensPerRequest,
    timeoutMs,
    signal: options?.signal,
    attachments: hasAttachments ? payload.attachments : undefined,
  };

  // 7. Executar especialista único ou coordenação multi-agente com proteção contra falhas parciais e ciclos
  try {
    let finalContent = '';
    let participatingAgents: AgentId[] = [];
    let specialistOutputs: AgentInternalResponse[] = [];
    let totalTokensIn = 0;
    let totalTokensOut = 0;
    let modelUsed = requestedAgent.defaultModel;
    let anySpecialistSuccess = false;
    let firstErrorReason = '';

    const isEnglish = payload.language === 'en-US' || payload.language === 'en-GB';
    const ambiguityNotice = detectPromptAmbiguity(
      payload.message,
      payload.language,
    );
    const contradictionNotices = detectPromptContradictions(payload.message);

    if (payload.agentId !== 'olhar-orchestrator') {
      const { response, tokensIn, tokensOut } = await runSpecialistAgent({
        agent: requestedAgent,
        userMessage: effectiveUserText,
        context: execContext,
        provider,
      });
      finalContent = [
        ...contradictionNotices.map((c) =>
          isEnglish ? `Coherence note: ${c}` : `Nota de coerência: ${c}`,
        ),
        response.result,
      ]
        .filter(Boolean)
        .join('\n\n');
      participatingAgents = [requestedAgent.id];
      specialistOutputs = [response];
      totalTokensIn = tokensIn;
      totalTokensOut = tokensOut;
      modelUsed = response.model;
      anySpecialistSuccess = true;
      repo.recordAgentMetric(
        requestedAgent.id,
        response.status,
        response.processingTimeMs,
      );
    } else {
      const targetSpecialistIds = selectSpecialistsForIntent(payload.message);
      const visitedSpecialists = new Set<AgentId>();
      const dedupedTargets: AgentId[] = [];
      for (const specId of targetSpecialistIds) {
        if (
          specId === 'olhar-orchestrator' ||
          visitedSpecialists.has(specId) ||
          visitedSpecialists.size >= MAX_SPECIALISTS_PER_RUN
        ) {
          continue;
        }
        visitedSpecialists.add(specId);
        dedupedTargets.push(specId);
      }

      const outputs = await Promise.all(
        dedupedTargets.map(async (specId): Promise<AgentInternalResponse> => {
          const specAgent = getAgentById(specId);
          if (!specAgent) {
            return {
              agentId: specId,
              agentName: specId,
              receivedRequest: payload.message,
              result: 'Especialista não encontrado.',
              dataUsed: [],
              limitations: ['Especialista desconhecido'],
              status: 'error',
              processingTimeMs: 1,
              providerOrigin: provider.origin,
              model: requestedAgent.defaultModel,
            };
          }

          const specPolicy = evaluateAgentExecutionPolicy({
            orgContext,
            agent: specAgent,
            mode: payload.mode,
            message: payload.message,
            policy,
            recentRunsLastHour: recentRuns,
          });

          if (!specPolicy.allowed) {
            repo.recordAgentMetric(specAgent.id, 'refused', 1);
            return {
              agentId: specAgent.id,
              agentName: specAgent.name,
              receivedRequest: payload.message,
              result: specPolicy.reason || 'Recusado por política.',
              dataUsed: [],
              limitations: [specPolicy.reason || 'Acesso negado'],
              status: 'refused',
              processingTimeMs: 1,
              providerOrigin: provider.origin,
              model: specAgent.defaultModel,
            };
          }

          try {
            const res = await runSpecialistAgent({
              agent: specAgent,
              userMessage: effectiveUserText,
              context: execContext,
              provider,
            });
            totalTokensIn += res.tokensIn;
            totalTokensOut += res.tokensOut;
            modelUsed = res.response.model;
            anySpecialistSuccess = true;
            repo.recordAgentMetric(
              specAgent.id,
              res.response.status,
              res.response.processingTimeMs,
            );
            return res.response;
          } catch (specErr) {
            const reason = redactSensitiveText(
              specErr instanceof Error
                ? specErr.message
                : 'Falha ao executar especialista.',
            );
            if (!firstErrorReason) firstErrorReason = reason;
            repo.recordAgentMetric(specAgent.id, 'error', 1);
            return {
              agentId: specAgent.id,
              agentName: specAgent.name,
              receivedRequest: payload.message,
              result: `Especialista indisponível nesta execução: ${reason}`,
              dataUsed: [],
              limitations: [reason],
              status: 'error',
              processingTimeMs: Math.max(1, Date.now() - startedAt),
              providerOrigin: provider.origin,
              model: specAgent.defaultModel,
            };
          }
        }),
      );

      if (!anySpecialistSuccess && firstErrorReason) {
        throw new Error(firstErrorReason);
      }

      participatingAgents = ['olhar-orchestrator', ...outputs.map((o) => o.agentId)];
      specialistOutputs = outputs;

      const consolidatedHeader = isEnglish
        ? `Participating agents: ${outputs.map((o) => o.agentName).join(' + ')}`
        : `Agentes participantes: ${outputs.map((o) => o.agentName).join(' + ')}`;
      const consolidatedBody = outputs
        .map((o) => `### ${o.agentName}\n${o.result}`)
        .join('\n\n');
      const limitationsNote = outputs.flatMap((o) => o.limitations);

      finalContent = [
        consolidatedHeader,
        ambiguityNotice || '',
        ...contradictionNotices,
        '',
        consolidatedBody,
        limitationsNote.length > 0
          ? isEnglish
            ? `\nGovernance notes: ${Array.from(new Set(limitationsNote)).join(' | ')}`
            : `\nNotas de governação: ${Array.from(new Set(limitationsNote)).join(' | ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      repo.recordAgentMetric(
        'olhar-orchestrator',
        payload.mode === 'assisted' ? 'awaiting_approval' : 'completed',
        Math.max(1, Date.now() - startedAt),
      );
    }

    const extracted =
      payload.mode === 'manual' && orgContext.role !== 'viewer'
        ? extractAndStripCrmMutations(finalContent)
        : { cleanText: finalContent, mutations: [] };

    const totalLatency = Math.max(1, Date.now() - startedAt);
    const assistantId = `msg-a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const finalStatus =
      payload.mode === 'assisted' ? 'awaiting_approval' : 'completed';

    const assistantMessage: AiMessage = {
      id: assistantId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      userId: payload.userId,
      role: 'assistant',
      content: extracted.cleanText,
      agentId: payload.agentId,
      mode: payload.mode,
      participatingAgents,
      specialistOutputs,
      providerOrigin: provider.origin,
      model: modelUsed,
      status: finalStatus,
      inputChannel,
      processingTimeMs: totalLatency,
      createdAt: Date.now(),
    };

    const run: AiAgentRun = {
      id: runId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      messageId: assistantId,
      agentId: payload.agentId,
      userId: payload.userId,
      idempotencyKey: payload.idempotencyKey,
      providerOrigin: provider.origin,
      model: modelUsed,
      status: finalStatus,
      tokensIn: totalTokensIn,
      tokensOut: totalTokensOut,
      latencyMs: totalLatency,
      createdAt: Date.now(),
    };

    await repo.saveMessage(assistantMessage);
    await repo.saveRun(run);
    await repo.appendAuditLog(
      createAuditEntry({
        organizationId: payload.organizationId,
        actorUserId: payload.userId,
        actorRole: orgContext.role,
        agentId: payload.agentId,
        runId,
        action: 'ai.chat.execute',
        resourceType: 'ai_conversation',
        resourceId: conversation.id,
        decision: 'allowed',
        reason: `Canal: ${inputChannel} | Participantes: ${participatingAgents.join(', ')}${
          extracted.mutations.length > 0
            ? ` | Ações CRM: ${extracted.mutations.map((m) => m.type).join(', ')}`
            : ''
        }`,
      }),
    );

    return {
      conversation,
      userMessage,
      assistantMessage,
      run,
      deduplicated: false,
      crmMutations:
        extracted.mutations.length > 0 ? extracted.mutations : undefined,
    };
  } catch (err) {
    const latency = Math.max(1, Date.now() - startedAt);
    const errMsg = redactSensitiveText(
      err instanceof Error
        ? err.message
        : 'Erro inesperado durante a execução do agente.',
    );
    const isAborted = /abort|cancel|interromp/i.test(errMsg);
    const status = isAborted ? 'aborted' : 'error';
    const assistantId = `msg-err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const runId = `run-err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const errorModel =
      provider.origin === 'gemini'
        ? GEMINI_TEXT_MODEL
        : provider.origin === 'claude'
          ? CLAUDE_DEFAULT_MODEL
          : requestedAgent.defaultModel;

    const errorMessageObj: AiMessage = {
      id: assistantId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      userId: payload.userId,
      role: 'assistant',
      content: `Não foi possível concluir a solicitação: ${errMsg}`,
      agentId: payload.agentId,
      mode: payload.mode,
      participatingAgents: [payload.agentId],
      providerOrigin: provider.origin,
      model: errorModel,
      status,
      inputChannel,
      processingTimeMs: latency,
      errorMessage: errMsg,
      createdAt: Date.now(),
    };

    const errorRun: AiAgentRun = {
      id: runId,
      organizationId: payload.organizationId,
      conversationId: conversation.id,
      messageId: assistantId,
      agentId: payload.agentId,
      userId: payload.userId,
      idempotencyKey: payload.idempotencyKey,
      providerOrigin: provider.origin,
      model: errorModel,
      status,
      tokensIn: 0,
      tokensOut: 0,
      latencyMs: latency,
      errorMessage: errMsg,
      createdAt: Date.now(),
    };

    await repo.saveMessage(errorMessageObj);
    await repo.saveRun(errorRun);
    repo.recordAgentMetric(payload.agentId, status, latency);
    await repo.appendAuditLog(
      createAuditEntry({
        organizationId: payload.organizationId,
        actorUserId: payload.userId,
        actorRole: orgContext.role,
        agentId: payload.agentId,
        runId,
        action: 'ai.chat.execute',
        resourceType: 'ai_conversation',
        resourceId: conversation.id,
        decision: 'error',
        reason: errMsg,
      }),
    );

    return {
      conversation,
      userMessage,
      assistantMessage: errorMessageObj,
      run: errorRun,
      deduplicated: false,
    };
  }
}
