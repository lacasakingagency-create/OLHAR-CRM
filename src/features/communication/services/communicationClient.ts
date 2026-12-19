import { supabase } from '../../../lib/supabase';
import { Lead } from '../../../types/crm';
import { AgentId } from '../../ai/types/ai';
import {
  AgentCommunicationConfig,
  AutonomousMissionRun,
  CommChannelType,
  CommunicationBudgetPolicy,
  CommunicationStateSnapshot,
  ProductScope,
} from '../types/communication';

async function buildAuthHeaders(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Sem sessão Supabase
    }
  }
  return headers;
}

async function readJsonResponse<T>(
  res: Response,
  fallbackMessage: string,
): Promise<T> {
  const rawText = await res.text().catch(() => '');
  let parsed: Record<string, unknown> | null = null;
  if (rawText.trim()) {
    try {
      const candidate = JSON.parse(rawText);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    const apiError =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : '';
    if (apiError) {
      throw new Error(apiError);
    }
    const snippet = rawText
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    throw new Error(
      snippet
        ? `${fallbackMessage} (HTTP ${res.status}: ${snippet})`
        : `${fallbackMessage} (HTTP ${res.status})`,
    );
  }

  if (!parsed) {
    throw new Error(
      `Resposta inválida do servidor na Central de Comunicação (HTTP ${res.status}). Verifique se as rotas /api/communication/* estão ativas.`,
    );
  }
  return parsed as T;
}

async function postAction<T>(payload: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/communication/action', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return readJsonResponse<T>(
    res,
    'Erro na ação da Central de Comunicação',
  );
}

export async function fetchCommunicationState(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  agentId?: string;
  channelType?: CommChannelType | 'all';
  period?: 'today' | '7d' | '30d' | 'all';
}): Promise<CommunicationStateSnapshot> {
  const qs = new URLSearchParams({
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
  });
  if (params.agentId) qs.set('agentId', params.agentId);
  if (params.channelType) qs.set('channelType', params.channelType);
  if (params.period) qs.set('period', params.period);

  const res = await fetch(`/api/communication/state?${qs.toString()}`, {
    headers: await buildAuthHeaders(),
  });
  return readJsonResponse<CommunicationStateSnapshot>(
    res,
    'Erro ao carregar dados da Central de Comunicação',
  );
}

export async function syncScopedLeadsToCommEngine(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  leads: Lead[];
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'sync_leads',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    leads: params.leads.map((l) => ({
      id: l.id,
      organizationId: params.organizationId,
      name: l.name,
      contact: l.contact,
      phone: l.phone,
      email: l.email,
      contacts: l.contacts || [],
      product: l.product,
      stage: l.stage,
      source: l.source,
      estimatedValue: l.estimatedValue,
      generalNotes: l.generalNotes,
      nextActionLabel: l.next?.label,
      nextActionTopic: l.next?.topic,
      nextActionAt: l.next?.t ?? null,
      events: l.events,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
    })),
  });
}

export async function saveAgentCommConfig(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  config: AgentCommunicationConfig;
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'agent',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    agentConfig: params.config,
  });
}

export async function saveCommBudgetPolicy(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  budgetPolicy: Omit<CommunicationBudgetPolicy, 'organizationId' | 'productScope'>;
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'budget',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    budgetPolicy: params.budgetPolicy,
  });
}

export async function saveCommConsent(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  leadId?: string | null;
  phoneE164: string;
  allowWhatsapp: boolean;
  allowCalls: boolean;
  allowAutonomousOutreach: boolean;
  optedOut: boolean;
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'consent',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    consent: {
      leadId: params.leadId ?? null,
      phoneE164: params.phoneE164,
      allowWhatsapp: params.allowWhatsapp,
      allowCalls: params.allowCalls,
      allowAutonomousOutreach: params.allowAutonomousOutreach,
      optedOut: params.optedOut,
      consentSource: 'crm_manual',
    },
  });
}

export async function saveCommTemplate(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  name: string;
  category: 'utility' | 'authentication' | 'marketing';
  language: string;
  twilioContentSid?: string;
  bodyTemplate: string;
  approvalStatus: 'pending' | 'approved' | 'rejected';
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'template',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    template: {
      name: params.name,
      category: params.category,
      language: params.language,
      twilioContentSid: params.twilioContentSid,
      bodyTemplate: params.bodyTemplate,
      approvalStatus: params.approvalStatus,
    },
  });
}

export async function saveCommChannel(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  channelType: CommChannelType;
  displayName: string;
  phoneNumberE164: string;
  isActive: boolean;
}): Promise<void> {
  await postAction({
    actionType: 'config',
    kind: 'channel',
    organizationId: params.organizationId,
    userId: params.userId,
    productScope: params.productScope,
    channel: {
      channelType: params.channelType,
      provider: 'twilio',
      displayName: params.displayName,
      phoneNumberE164: params.phoneNumberE164,
      isActive: params.isActive,
    },
  });
}

export async function sendManualWhatsapp(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  agentId: AgentId;
  toPhone: string;
  body?: string;
  templateId?: string;
  conversationId?: string;
  leadId?: string | null;
  contactName?: string;
  senderType?: 'ai_agent' | 'human_staff';
  alreadyApproved?: boolean;
}): Promise<{ ok: boolean; requiresApproval?: boolean; error?: string }> {
  const res = await fetch('/api/communication/action', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      actionType: 'send',
      operation: 'whatsapp',
      ...params,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    requiresApproval?: boolean;
    error?: string;
  };
  if (!res.ok && !data.requiresApproval) {
    throw new Error(data.error || `Erro HTTP ${res.status} ao enviar WhatsApp.`);
  }
  return {
    ok: Boolean(data.ok),
    requiresApproval: data.requiresApproval,
    error: data.error,
  };
}

export async function approvePendingWhatsappMessage(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  messageId: string;
  approved: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch('/api/communication/action', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      actionType: 'send',
      operation: 'approve_message',
      ...params,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Erro ao aprovar mensagem.');
  }
  return { ok: Boolean(data.ok), error: data.error };
}

export async function initiateManualCall(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  agentId: AgentId;
  toPhone: string;
  objective?: string;
  leadId?: string | null;
  alreadyApproved?: boolean;
}): Promise<{ ok: boolean; requiresApproval?: boolean; error?: string }> {
  const res = await fetch('/api/communication/action', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      actionType: 'send',
      operation: 'call',
      ...params,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    requiresApproval?: boolean;
    error?: string;
  };
  if (!res.ok && !data.requiresApproval) {
    throw new Error(data.error || 'Não foi possível iniciar a chamada.');
  }
  return {
    ok: Boolean(data.ok),
    requiresApproval: data.requiresApproval,
    error: data.error,
  };
}

export async function markConversationCompleted(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  conversationId: string;
}): Promise<void> {
  await postAction({
    actionType: 'send',
    operation: 'complete_conversation',
    ...params,
  });
}

export async function startAutonomousCommMission(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  agentId: AgentId;
  channel: CommChannelType;
  objective: string;
  leadIds?: string[];
  templateId?: string;
}): Promise<{ ok: boolean; mission: AutonomousMissionRun; error?: string }> {
  const res = await fetch('/api/communication/action', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      actionType: 'autonomous',
      action: 'start',
      ...params,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    mission?: AutonomousMissionRun;
    error?: string;
  };
  if (!data.mission) {
    throw new Error(data.error || 'Erro ao executar missão autónoma.');
  }
  return {
    ok: Boolean(data.ok),
    mission: data.mission,
    error: data.error,
  };
}

export async function controlAutonomousCommMission(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  missionId: string;
  action: 'pause' | 'resume' | 'stop';
}): Promise<AutonomousMissionRun> {
  const data = await postAction<{ ok: boolean; mission: AutonomousMissionRun }>({
    actionType: 'autonomous',
    ...params,
  });
  return data.mission;
}

export async function triggerHumanHandoff(params: {
  organizationId: string;
  userId: string;
  productScope: ProductScope;
  operation: 'transfer_conversation' | 'transfer_call' | 'resolve_handoff';
  conversationId?: string;
  callId?: string;
  handoffId?: string;
  fromAgentId?: AgentId;
  reason?: string;
  handoffStatus?: 'accepted' | 'resolved';
}): Promise<void> {
  await postAction({
    actionType: 'handoff',
    ...params,
  });
}
