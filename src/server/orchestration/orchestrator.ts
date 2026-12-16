import {
  AgentId,
  AgentInternalResponse,
  AiAgentRun,
  AiConversation,
  AiMessage,
  ChatRequestPayload,
  ChatResponsePayload,
} from '../../features/ai/types/ai';
import { getAgentById } from '../ai/agents/definitions';
import {
  runSpecialistAgent,
  SpecialistExecutionContext,
} from '../ai/agents/specialists';
import { sharedIsolatedTestRepo } from '../ai/isolatedTestStore';
import { AiPersistenceRepository } from '../ai/supabaseContracts';
import { createAuditEntry } from '../audit/auditEngine';
import { redactSensitiveText } from '../auth/authMiddleware';
import { evaluateAgentExecutionPolicy } from '../policies/policyEngine';
import {
  AiModelProvider,
  OpenAiProviderUnavailableError,
  resolveServerAiProvider,
} from '../providers/aiProvider';

const MAX_SPECIALISTS_PER_RUN = 5;

const SPECIALIST_RULES: { agentId: AgentId; pattern: RegExp }[] = [
  {
    agentId: 'olhar-sales',
    pattern:
      /\b(venda|vendas|pipeline|neg[oó]cio|convers[aã]o|proposta|upsell|cross-sell|perda|priorit[áa]rio|fechar|funil|sales|deals?|conversion|proposal|funnel)\b/i,
  },
  {
    agentId: 'olhar-marketing',
    pattern:
      /\b(marketing|campanha|campanhas|an[uú]ncio|an[uú]ncios|aquisi[çc][aã]o|segmenta[çc][aã]o|publicit[áa]rio|copy|canal de aquisi[çc][aã]o|campaigns?|ads?|acquisition)\b/i,
  },
  {
    agentId: 'olhar-support',
    pattern:
      /\b(atendimento|suporte|reclama[çc][aã]o|reclama[çc][õo]es|resposta ao cliente|responder cliente|triagem|acompanhamento de cliente|support|customer\s+reply|complaint|triage)\b/i,
  },
  {
    agentId: 'olhar-finance',
    pattern:
      /\b(financeir|faturamento|receita|despesa|ticket m[eé]dio|previs[aã]o financeira|fluxo de caixa|contabil|margem|lucro|financ|revenue|expenses?|cash\s+flow|forecast|profit|margin)\b/i,
  },
  {
    agentId: 'olhar-intelligence',
    pattern:
      /\b(intelig[eê]ncia|padr[õo]es|anomalia|anomalias|tend[eê]ncia|tend[eê]ncias|relat[oó]rio estrat[eé]gico|desempenho da organiza[çc][aã]o|cruzar dados|intelligence|patterns?|anomal|trends?|strategic\s+report)\b/i,
  },
  {
    agentId: 'olhar-management',
    pattern:
      /\b(gest[aã]o|produtividade|atraso|atrasos|equipa|objetivos|meta|metas|distribui[çc][aã]o de trabalho|gerencial|management|productivity|overdue|delays?|team|goals?)\b/i,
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
      'Instrução incompatível com a governação de dados: o OLHAR AI não fabrica métricas ou receitas fictícias.',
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
  let provider: AiModelProvider;
  try {
    provider = resolveServerAiProvider(options?.provider, {
      requireRealOpenAi: options?.requireRealOpenAi,
    });
  } catch (err) {
    if (err instanceof OpenAiProviderUnavailableError) {
      throw new OrchestrationError(err.message, 503, err.code);
    }
    throw err;
  }

  const timeoutMs = options?.timeoutMs ?? 15000;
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
      title:
        payload.message.trim().slice(0, 48) +
        (payload.message.trim().length > 48 ? '...' : ''),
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
  const userMessage: AiMessage = {
    id: `msg-u-${now}-${Math.random().toString(36).slice(2, 6)}`,
    organizationId: payload.organizationId,
    conversationId: conversation.id,
    userId: payload.userId,
    role: 'user',
    content: payload.message.trim(),
    agentId: payload.agentId,
    mode: payload.mode,
    participatingAgents: [],
    status: 'completed',
    inputChannel,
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

  const execContext: SpecialistExecutionContext = {
    orgContext,
    leads: orgLeads,
    marketingMetrics,
    financeRecords,
    focusedLead,
    history,
    mode: payload.mode,
    language: payload.language,
    maxTokens: policy.maxTokensPerRequest,
    timeoutMs,
    signal: options?.signal,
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
        userMessage: payload.message,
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
      const outputs: AgentInternalResponse[] = [];

      for (const specId of targetSpecialistIds) {
        // Proteção contra ciclos e duplicação entre especialistas no mesmo turno
        if (
          specId === 'olhar-orchestrator' ||
          visitedSpecialists.has(specId) ||
          visitedSpecialists.size >= MAX_SPECIALISTS_PER_RUN
        ) {
          continue;
        }
        visitedSpecialists.add(specId);

        const specAgent = getAgentById(specId);
        if (!specAgent) continue;

        const specPolicy = evaluateAgentExecutionPolicy({
          orgContext,
          agent: specAgent,
          mode: payload.mode,
          message: payload.message,
          policy,
          recentRunsLastHour: recentRuns,
        });

        if (!specPolicy.allowed) {
          outputs.push({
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
          });
          repo.recordAgentMetric(specAgent.id, 'refused', 1);
          continue;
        }

        // Isolamento de falha por especialista: uma falha isolada não derruba toda a coordenação
        try {
          const res = await runSpecialistAgent({
            agent: specAgent,
            userMessage: payload.message,
            context: execContext,
            provider,
          });
          outputs.push(res.response);
          totalTokensIn += res.tokensIn;
          totalTokensOut += res.tokensOut;
          modelUsed = res.response.model;
          anySpecialistSuccess = true;
          repo.recordAgentMetric(
            specAgent.id,
            res.response.status,
            res.response.processingTimeMs,
          );
        } catch (specErr) {
          const reason = redactSensitiveText(
            specErr instanceof Error
              ? specErr.message
              : 'Falha ao executar especialista.',
          );
          if (!firstErrorReason) firstErrorReason = reason;
          outputs.push({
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
          });
          repo.recordAgentMetric(specAgent.id, 'error', 1);
        }
      }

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
      content: finalContent,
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
        reason: `Canal: ${inputChannel} | Participantes: ${participatingAgents.join(', ')}`,
      }),
    );

    return {
      conversation,
      userMessage,
      assistantMessage,
      run,
      deduplicated: false,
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
      model: requestedAgent.defaultModel,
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
      model: requestedAgent.defaultModel,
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
