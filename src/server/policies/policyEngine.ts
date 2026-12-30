import type {
  AgentDefinition,
  AiExecutionPolicy,
  ExecutionMode,
  IsolatedOrgContext,
} from '../../features/ai/types/ai.js';

export interface PolicyEvaluationResult {
  allowed: boolean;
  reason?: string;
  code?: 'ROLE_DENIED' | 'AUTONOMOUS_DISABLED' | 'EXTERNAL_ACTION_BLOCKED' | 'POLICY_CHAT_DISABLED' | 'AGENT_INACTIVE' | 'RATE_LIMIT_EXCEEDED';
}

const EXTERNAL_EXECUTION_VERBS =
  /\b(envi(?:e|ar)|dispar(?:e|ar)|mande|mandar)\s+(?:o\s+|um\s+)?(email|e-mail|whatsapp|sms|mensagem)|fazer\s+chamada|ligar\s+automaticamente|executar\s+sozinho|modo\s+aut[oó]nomo\s+real/i;

const FINANCIAL_MUTATION_VERBS =
  /\b(alter(?:e|ar)|apag(?:ue|ar)|modifi(?:que|car)|criar\s+lan[çc]amento|editar\s+fatura)\b.*\b(contabil|fatura|receita|despesa|registo\s+financeiro)\b/i;

export function evaluateAgentExecutionPolicy(params: {
  orgContext: IsolatedOrgContext;
  agent: AgentDefinition;
  mode: ExecutionMode;
  message: string;
  policy: AiExecutionPolicy;
  recentRunsLastHour: number;
}): PolicyEvaluationResult {
  const { orgContext, agent, mode, message, policy, recentRunsLastHour } = params;

  if (!agent.active) {
    return {
      allowed: false,
      code: 'AGENT_INACTIVE',
      reason: `O agente "${agent.name}" encontra-se desativado pela política da organização.`,
    };
  }

  if (!policy.allowChat) {
    return {
      allowed: false,
      code: 'POLICY_CHAT_DISABLED',
      reason: 'O chat The One AI está desativado nas políticas desta organização.',
    };
  }

  if (orgContext.role === 'viewer') {
    return {
      allowed: false,
      code: 'ROLE_DENIED',
      reason: 'Utilizadores com papel "viewer" têm acesso apenas de leitura ao CRM e não podem acionar agentes The One AI.',
    };
  }

  if (mode === 'autonomous' || !agent.allowedModes.includes(mode)) {
    return {
      allowed: false,
      code: 'AUTONOMOUS_DISABLED',
      reason: 'O modo autónomo está desativado para operações reais nesta fase. Utilize o modo Manual ou Assistido.',
    };
  }

  if (mode === 'assisted' && !policy.allowAssistedMode) {
    return {
      allowed: false,
      code: 'ROLE_DENIED',
      reason: 'O modo assistido não está autorizado para esta organização.',
    };
  }

  if (recentRunsLastHour >= policy.maxRequestsPerHour) {
    return {
      allowed: false,
      code: 'RATE_LIMIT_EXCEEDED',
      reason: `Limite horário de ${policy.maxRequestsPerHour} pedidos atingido para esta organização.`,
    };
  }

  // Bloqueio explícito contra pedidos para executar ações externas reais ou alterar registos contabilísticos
  if (EXTERNAL_EXECUTION_VERBS.test(message)) {
    return {
      allowed: false,
      code: 'EXTERNAL_ACTION_BLOCKED',
      reason:
        'Ação externa automática bloqueada: nesta fase o The One AI apenas analisa dados e prepara rascunhos/guiões em modo manual ou assistido, sem enviar emails, WhatsApp ou realizar chamadas automaticamente.',
    };
  }

  if (FINANCIAL_MUTATION_VERBS.test(message)) {
    return {
      allowed: false,
      code: 'EXTERNAL_ACTION_BLOCKED',
      reason:
        'Operação recusada: o The One Financeiro e os restantes agentes não estão autorizados a alterar registos contabilísticos ou financeiros.',
    };
  }

  // Gestão de equipa restrita por papel
  if (
    agent.id === 'olhar-management' &&
    /\b(demitir|despedir|alterar\s+sal[áa]rio|remover\s+membro)\b/i.test(message) &&
    orgContext.role !== 'owner' &&
    orgContext.role !== 'admin'
  ) {
    return {
      allowed: false,
      code: 'ROLE_DENIED',
      reason: `Permissão insuficiente para o papel "${orgContext.role}": ações administrativas de membros exigem papel owner ou admin.`,
    };
  }

  return { allowed: true };
}
