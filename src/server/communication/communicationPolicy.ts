import type {
  AgentCommunicationConfig,
  CommOperationMode,
  CommunicationBudgetPolicy,
  CommunicationConsent,
  CommunicationTemplate,
} from '../../features/communication/types/communication.js';
import { isValidE164, normalizePhoneE164 } from './twilioSecurity.js';

export interface CommunicationPolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reason?: string;
  code?: string;
}

export function isWithinServiceHours(
  config: AgentCommunicationConfig,
  now = Date.now(),
): boolean {
  const { timezone, start, end, weekdays } = config.serviceHours;
  try {
    const date = new Date(now);
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Africa/Luanda',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || '';
    const hourStr = parts.find((p) => p.type === 'hour')?.value || '00';
    const minuteStr = parts.find((p) => p.type === 'minute')?.value || '00';

    const dayMap: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    const dayNum = dayMap[weekdayStr] ?? date.getDay();
    if (Array.isArray(weekdays) && weekdays.length > 0 && !weekdays.includes(dayNum)) {
      return false;
    }

    const currentHHmm = `${hourStr}:${minuteStr}`;
    if (start <= end) {
      return currentHHmm >= start && currentHHmm <= end;
    }
    return currentHHmm >= start || currentHHmm <= end;
  } catch {
    return true;
  }
}

export function isWhatsapp24hWindowOpen(
  consent: CommunicationConsent | null | undefined,
  now = Date.now(),
): boolean {
  if (!consent) return false;
  if (consent.whatsappWindowExpiresAt && consent.whatsappWindowExpiresAt > now) {
    return true;
  }
  if (consent.lastInboundWhatsappAt) {
    return now - consent.lastInboundWhatsappAt <= 24 * 3600 * 1000;
  }
  return false;
}

export function evaluateOutboundWhatsappPolicy(params: {
  agentConfig: AgentCommunicationConfig;
  operationMode: CommOperationMode;
  targetPhoneRaw: string;
  consent?: CommunicationConsent | null;
  isInitiatingNewConversation: boolean;
  template?: CommunicationTemplate | null;
  agentMessagesToday: number;
  orgMessagesToday: number;
  orgCostTodayUsd: number;
  budgetPolicy: CommunicationBudgetPolicy;
  alreadyApproved?: boolean;
  now?: number;
}): CommunicationPolicyDecision {
  const now = params.now ?? Date.now();
  const phoneE164 = normalizePhoneE164(params.targetPhoneRaw);
  if (!isValidE164(phoneE164)) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'INVALID_PHONE_E164',
      reason: 'Número de telefone inválido para WhatsApp (use formato E.164, ex: +244923000000).',
    };
  }

  if (params.consent?.optedOut) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'CONTACT_OPTED_OUT',
      reason: 'O contacto solicitou cancelamento (opt-out) e não pode receber mensagens.',
    };
  }

  if (!params.agentConfig.canSendMessages) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_WHATSAPP_SEND_DISABLED',
      reason: `O agente "${params.agentConfig.agentId}" não tem permissão ativa para enviar mensagens WhatsApp.`,
    };
  }

  if (
    params.isInitiatingNewConversation &&
    !params.agentConfig.canInitiateConversations
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_INITIATE_DISABLED',
      reason: `O agente "${params.agentConfig.agentId}" não tem permissão para iniciar novas conversas proativamente.`,
    };
  }

  if (
    params.operationMode === 'autonomous' &&
    !params.agentConfig.canWorkAutonomously
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_AUTONOMOUS_DISABLED',
      reason: `O modo autónomo está desativado nas permissões do agente "${params.agentConfig.agentId}".`,
    };
  }

  if (
    params.operationMode === 'autonomous' &&
    !isWithinServiceHours(params.agentConfig, now)
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'OUTSIDE_SERVICE_HOURS',
      reason: `Fora do horário de atendimento configurado (${params.agentConfig.serviceHours.start}–${params.agentConfig.serviceHours.end} ${params.agentConfig.serviceHours.timezone}).`,
    };
  }

  if (!params.consent || !params.consent.allowWhatsapp) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'WHATSAPP_CONSENT_REQUIRED',
      reason: 'Consentimento explícito para WhatsApp não registado para este contacto.',
    };
  }

  if (
    params.operationMode === 'autonomous' &&
    !params.consent.allowAutonomousOutreach
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AUTONOMOUS_CONSENT_REQUIRED',
      reason: 'Contacto não autorizou comunicações autónomas.',
    };
  }

  const windowOpen = isWhatsapp24hWindowOpen(params.consent, now);
  if (!windowOpen) {
    if (!params.template || params.template.approvalStatus !== 'approved') {
      return {
        allowed: false,
        requiresApproval: false,
        code: 'WHATSAPP_TEMPLATE_REQUIRED',
        reason:
          'Fora da janela de 24h do WhatsApp Business: utilize um template aprovado.',
      };
    }
  }

  if (params.agentMessagesToday >= params.agentConfig.dailyLimit) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_DAILY_LIMIT_REACHED',
      reason: `Limite diário do agente (${params.agentConfig.dailyLimit}) atingido.`,
    };
  }

  if (params.orgMessagesToday >= params.budgetPolicy.dailyMessageLimit) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'ORG_DAILY_MESSAGE_LIMIT',
      reason: `Limite diário de mensagens da organização (${params.budgetPolicy.dailyMessageLimit}) atingido.`,
    };
  }

  if (params.orgCostTodayUsd >= params.budgetPolicy.dailyCostLimitUsd) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'DAILY_COST_LIMIT_EXCEEDED',
      reason: `Teto diário de custos (${params.budgetPolicy.dailyCostLimitUsd} USD) atingido.`,
    };
  }

  if (params.agentConfig.requiresHumanApproval && !params.alreadyApproved) {
    return {
      allowed: false,
      requiresApproval: true,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'Mensagem preparada e colocada em fila para aprovação humana antes do envio.',
    };
  }

  return { allowed: true, requiresApproval: false };
}

export function evaluateOutboundCallPolicy(params: {
  agentConfig: AgentCommunicationConfig;
  operationMode: CommOperationMode;
  targetPhoneRaw: string;
  consent?: CommunicationConsent | null;
  agentCallsToday: number;
  orgCallsToday: number;
  orgCostTodayUsd: number;
  budgetPolicy: CommunicationBudgetPolicy;
  alreadyApproved?: boolean;
  now?: number;
}): CommunicationPolicyDecision {
  const now = params.now ?? Date.now();
  const phoneE164 = normalizePhoneE164(params.targetPhoneRaw);
  if (!isValidE164(phoneE164)) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'INVALID_PHONE_E164',
      reason: 'Número inválido para chamada telefónica (use formato E.164).',
    };
  }

  if (params.consent?.optedOut) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'CONTACT_OPTED_OUT',
      reason: 'O contacto solicitou opt-out e está bloqueado para chamadas.',
    };
  }

  if (!params.agentConfig.canMakeCalls) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_OUTBOUND_CALLS_DISABLED',
      reason: `O agente "${params.agentConfig.agentId}" não tem permissão ativa para efetuar chamadas telefónicas.`,
    };
  }

  if (
    params.operationMode === 'autonomous' &&
    !params.agentConfig.canWorkAutonomously
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_AUTONOMOUS_DISABLED',
      reason: `Modo autónomo desativado para o agente "${params.agentConfig.agentId}".`,
    };
  }

  if (
    params.operationMode === 'autonomous' &&
    !isWithinServiceHours(params.agentConfig, now)
  ) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'OUTSIDE_SERVICE_HOURS',
      reason: `Fora do horário de atendimento configurado (${params.agentConfig.serviceHours.start}–${params.agentConfig.serviceHours.end}).`,
    };
  }

  if (!params.consent || !params.consent.allowCalls) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'CALL_CONSENT_REQUIRED',
      reason: 'Consentimento explícito para chamadas telefónicas não registado.',
    };
  }

  if (params.agentCallsToday >= params.agentConfig.dailyLimit) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'AGENT_DAILY_LIMIT_REACHED',
      reason: `Limite diário do agente (${params.agentConfig.dailyLimit}) atingido.`,
    };
  }

  if (params.orgCallsToday >= params.budgetPolicy.dailyCallLimit) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'ORG_DAILY_CALL_LIMIT',
      reason: `Limite diário de chamadas da organização (${params.budgetPolicy.dailyCallLimit}) atingido.`,
    };
  }

  if (params.orgCostTodayUsd >= params.budgetPolicy.dailyCostLimitUsd) {
    return {
      allowed: false,
      requiresApproval: false,
      code: 'DAILY_COST_LIMIT_EXCEEDED',
      reason: `Teto diário de custos (${params.budgetPolicy.dailyCostLimitUsd} USD) atingido.`,
    };
  }

  if (params.agentConfig.requiresHumanApproval && !params.alreadyApproved) {
    return {
      allowed: false,
      requiresApproval: true,
      code: 'HUMAN_APPROVAL_REQUIRED',
      reason: 'Chamada exige aprovação humana prévia antes da marcação telefónica.',
    };
  }

  return { allowed: true, requiresApproval: false };
}
