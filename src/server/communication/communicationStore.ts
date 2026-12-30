import type {
  AgentCommunicationConfig,
  AutonomousMissionRun,
  CommChannelType,
  CommunicationAuditLog,
  CommunicationBudgetPolicy,
  CommunicationCall,
  CommunicationChannel,
  CommunicationConsent,
  CommunicationConversation,
  CommunicationDashboardMetrics,
  CommunicationHandoff,
  CommunicationMessage,
  CommunicationStateSnapshot,
  CommunicationTemplate,
  CommunicationUsageRecord,
} from '../../features/communication/types/communication.js';
import type { AgentId } from '../../features/ai/types/ai.js';
import { OLHAR_AGENTS } from '../ai/agents/definitions.js';
import { getTwilioIntegrationStatus } from './twilioClient.js';
import { normalizePhoneE164 } from './twilioSecurity.js';

export function todayDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function createDefaultAgentCommConfig(
  organizationId: string,
  agentId: AgentId,
): AgentCommunicationConfig {
  const isVoiceOrSupport =
    agentId === 'olhar-support' ||
    agentId === 'olhar-sales' ||
    agentId === 'olhar-prospecting' ||
    agentId === 'olhar-orchestrator';

  const departmentMap: Record<AgentId, string> = {
    'olhar-orchestrator': 'Coordenação',
    'olhar-sales': 'Comercial',
    'olhar-marketing': 'Marketing',
    'olhar-support': 'Atendimento',
    'olhar-finance': 'Financeiro',
    'olhar-intelligence': 'Inteligência',
    'olhar-management': 'Gestão',
    'olhar-prospecting': 'Prospecção',
    'olhar-automation': 'Automação',
  };

  return {
    agentId,
    organizationId,
    canReceiveMessages: isVoiceOrSupport,
    canSendMessages: isVoiceOrSupport,
    canReceiveCalls:
      agentId === 'olhar-support' ||
      agentId === 'olhar-sales' ||
      agentId === 'olhar-orchestrator',
    canMakeCalls: false,
    canInitiateConversations: false,
    canWorkAutonomously: false,
    requiresHumanApproval: true,
    serviceHours: {
      timezone: 'Africa/Luanda',
      start: '08:00',
      end: '18:00',
      weekdays: [1, 2, 3, 4, 5],
    },
    dailyLimit: 50,
    language: 'pt-AO',
    personality:
      'Profissional, claro, empático e focado em resolver o pedido do cliente com base nos dados autorizados do CRM.',
    department: departmentMap[agentId] || 'Comercial',
    assignedPhoneNumber: '',
    updatedAt: Date.now(),
  };
}

/**
 * Repositório central do AI COMMUNICATION ENGINE.
 * Mantém isolamento absoluto por organizationId.
 */
export class CommunicationStore {
  private agentConfigs = new Map<string, Map<AgentId, AgentCommunicationConfig>>();
  private budgetPolicies = new Map<string, CommunicationBudgetPolicy>();
  private channels = new Map<string, CommunicationChannel[]>();
  private consents = new Map<string, CommunicationConsent[]>();
  private templates = new Map<string, CommunicationTemplate[]>();
  private conversations = new Map<string, CommunicationConversation[]>();
  private messages = new Map<string, CommunicationMessage[]>();
  private calls = new Map<string, CommunicationCall[]>();
  private handoffs = new Map<string, CommunicationHandoff[]>();
  private usage = new Map<string, CommunicationUsageRecord[]>();
  private auditLogs = new Map<string, CommunicationAuditLog[]>();
  private missions = new Map<string, AutonomousMissionRun[]>();

  getAgentConfigs(organizationId: string): AgentCommunicationConfig[] {
    let map = this.agentConfigs.get(organizationId);
    if (!map) {
      map = new Map<AgentId, AgentCommunicationConfig>();
      for (const agent of OLHAR_AGENTS) {
        map.set(agent.id, createDefaultAgentCommConfig(organizationId, agent.id));
      }
      this.agentConfigs.set(organizationId, map);
    }
    return Array.from(map.values());
  }

  getAgentConfig(organizationId: string, agentId: AgentId): AgentCommunicationConfig {
    const list = this.getAgentConfigs(organizationId);
    return (
      list.find((c) => c.agentId === agentId) ||
      createDefaultAgentCommConfig(organizationId, agentId)
    );
  }

  upsertAgentConfig(config: AgentCommunicationConfig): AgentCommunicationConfig {
    this.getAgentConfigs(config.organizationId);
    const map = this.agentConfigs.get(config.organizationId)!;
    const updated = { ...config, updatedAt: Date.now() };
    map.set(config.agentId, updated);
    return updated;
  }

  getBudgetPolicy(organizationId: string): CommunicationBudgetPolicy {
    let policy = this.budgetPolicies.get(organizationId);
    if (!policy) {
      policy = {
        organizationId,
        dailyCostLimitUsd: 15,
        dailyMessageLimit: 250,
        dailyCallLimit: 50,
      };
      this.budgetPolicies.set(organizationId, policy);
    }
    return policy;
  }

  setBudgetPolicy(policy: CommunicationBudgetPolicy): CommunicationBudgetPolicy {
    this.budgetPolicies.set(policy.organizationId, { ...policy });
    return policy;
  }

  listChannels(organizationId: string): CommunicationChannel[] {
    return this.channels.get(organizationId) || [];
  }

  upsertChannel(channel: CommunicationChannel): CommunicationChannel {
    const key = channel.organizationId;
    const list = this.channels.get(key) || [];
    const normalized: CommunicationChannel = {
      ...channel,
      phoneNumberE164: normalizePhoneE164(channel.phoneNumberE164) || channel.phoneNumberE164,
      updatedAt: Date.now(),
    };
    const idx = list.findIndex((c) => c.id === normalized.id);
    if (idx >= 0) list[idx] = normalized;
    else list.unshift(normalized);
    this.channels.set(key, list);
    return normalized;
  }

  findChannelByPhone(
    channelType: CommChannelType,
    phoneNumberRaw: string,
  ): CommunicationChannel | null {
    const target = normalizePhoneE164(phoneNumberRaw);
    if (!target) return null;
    for (const list of this.channels.values()) {
      const found = list.find(
        (c) =>
          c.isActive &&
          c.channelType === channelType &&
          normalizePhoneE164(c.phoneNumberE164) === target,
      );
      if (found) return found;
    }
    return null;
  }

  listConsents(organizationId: string): CommunicationConsent[] {
    return this.consents.get(organizationId) || [];
  }

  getConsentByPhone(
    organizationId: string,
    phoneRaw: string,
  ): CommunicationConsent | null {
    const phoneE164 = normalizePhoneE164(phoneRaw);
    if (!phoneE164) return null;
    return (
      this.listConsents(organizationId).find(
        (c) => normalizePhoneE164(c.phoneE164) === phoneE164,
      ) || null
    );
  }

  upsertConsent(consent: CommunicationConsent): CommunicationConsent {
    const key = consent.organizationId;
    const list = this.consents.get(key) || [];
    const phoneE164 = normalizePhoneE164(consent.phoneE164) || consent.phoneE164;
    const normalized: CommunicationConsent = {
      ...consent,
      phoneE164,
      updatedAt: Date.now(),
    };
    const idx = list.findIndex(
      (c) => normalizePhoneE164(c.phoneE164) === phoneE164 || c.id === consent.id,
    );
    if (idx >= 0) list[idx] = normalized;
    else list.unshift(normalized);
    this.consents.set(key, list);
    return normalized;
  }

  listTemplates(organizationId: string): CommunicationTemplate[] {
    return this.templates.get(organizationId) || [];
  }

  upsertTemplate(tpl: CommunicationTemplate): CommunicationTemplate {
    const key = tpl.organizationId;
    const list = this.templates.get(key) || [];
    const idx = list.findIndex((t) => t.id === tpl.id);
    if (idx >= 0) list[idx] = tpl;
    else list.unshift(tpl);
    this.templates.set(key, list);
    return tpl;
  }

  listConversations(organizationId: string): CommunicationConversation[] {
    return [...(this.conversations.get(organizationId) || [])].sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt,
    );
  }

  getConversationById(
    organizationId: string,
    conversationId: string,
  ): CommunicationConversation | null {
    return (
      this.listConversations(organizationId).find((c) => c.id === conversationId) ||
      null
    );
  }

  findConversationByPhone(
    organizationId: string,
    channelType: CommChannelType,
    phoneRaw: string,
  ): CommunicationConversation | null {
    const target = normalizePhoneE164(phoneRaw);
    if (!target) return null;
    return (
      this.listConversations(organizationId).find(
        (c) =>
          c.channelType === channelType &&
          normalizePhoneE164(c.contactPhoneE164) === target &&
          c.status !== 'completed',
      ) || null
    );
  }

  saveConversation(conv: CommunicationConversation): CommunicationConversation {
    const key = conv.organizationId;
    const list = this.conversations.get(key) || [];
    const idx = list.findIndex((c) => c.id === conv.id);
    if (idx >= 0) list[idx] = conv;
    else list.unshift(conv);
    this.conversations.set(key, list);
    return conv;
  }

  listMessages(
    organizationId: string,
    conversationId?: string,
  ): CommunicationMessage[] {
    const all = this.messages.get(organizationId) || [];
    const filtered = conversationId
      ? all.filter((m) => m.conversationId === conversationId)
      : all;
    return [...filtered].sort((a, b) => a.createdAt - b.createdAt);
  }

  findMessageByExternalId(
    organizationId: string,
    externalMessageId: string,
  ): CommunicationMessage | null {
    if (!externalMessageId) return null;
    const all = this.messages.get(organizationId) || [];
    return (
      all.find((m) => m.externalMessageId === externalMessageId) || null
    );
  }

  getMessageById(
    organizationId: string,
    messageId: string,
  ): CommunicationMessage | null {
    const all = this.messages.get(organizationId) || [];
    return all.find((m) => m.id === messageId) || null;
  }

  saveMessage(msg: CommunicationMessage): CommunicationMessage {
    const key = msg.organizationId;
    const list = this.messages.get(key) || [];
    const idx = list.findIndex((m) => m.id === msg.id);
    if (idx >= 0) list[idx] = msg;
    else list.push(msg);
    this.messages.set(key, list);
    return msg;
  }

  listCalls(organizationId: string): CommunicationCall[] {
    return [...(this.calls.get(organizationId) || [])].sort(
      (a, b) => b.startedAt - a.startedAt,
    );
  }

  findCallByExternalSid(
    organizationId: string,
    callSid: string,
  ): CommunicationCall | null {
    if (!callSid) return null;
    return (
      this.listCalls(organizationId).find((c) => c.externalCallSid === callSid) ||
      null
    );
  }

  findCallByAnySid(callSid: string): CommunicationCall | null {
    if (!callSid) return null;
    for (const list of this.calls.values()) {
      const found = list.find((c) => c.externalCallSid === callSid || c.id === callSid);
      if (found) return found;
    }
    return null;
  }

  saveCall(call: CommunicationCall): CommunicationCall {
    const key = call.organizationId;
    const list = this.calls.get(key) || [];
    const idx = list.findIndex((c) => c.id === call.id);
    if (idx >= 0) list[idx] = call;
    else list.unshift(call);
    this.calls.set(key, list);
    return call;
  }

  listHandoffs(organizationId: string): CommunicationHandoff[] {
    return [...(this.handoffs.get(organizationId) || [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  saveHandoff(handoff: CommunicationHandoff): CommunicationHandoff {
    const key = handoff.organizationId;
    const list = this.handoffs.get(key) || [];
    const idx = list.findIndex((h) => h.id === handoff.id);
    if (idx >= 0) list[idx] = handoff;
    else list.unshift(handoff);
    this.handoffs.set(key, list);
    return handoff;
  }

  listUsage(organizationId: string): CommunicationUsageRecord[] {
    return [...(this.usage.get(organizationId) || [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  recordUsage(rec: CommunicationUsageRecord): CommunicationUsageRecord {
    const key = rec.organizationId;
    const list = this.usage.get(key) || [];
    list.unshift(rec);
    this.usage.set(key, list);
    return rec;
  }

  getDailyStats(
    organizationId: string,
    agentId?: AgentId,
    now = Date.now(),
  ): {
    agentMessagesToday: number;
    agentCallsToday: number;
    orgMessagesToday: number;
    orgCallsToday: number;
    orgCostTodayUsd: number;
  } {
    const dateKey = todayDateKey(now);
    const startOfDay = new Date(`${dateKey}T00:00:00.000Z`).getTime();

    const msgs = (this.messages.get(organizationId) || []).filter(
      (m) =>
        m.direction === 'outbound' &&
        m.deliveryStatus !== 'blocked' &&
        m.approvalStatus !== 'pending_approval' &&
        m.createdAt >= startOfDay,
    );
    const calls = (this.calls.get(organizationId) || []).filter(
      (c) =>
        c.direction === 'outbound' &&
        c.status !== 'blocked' &&
        c.startedAt >= startOfDay,
    );
    const usageToday = (this.usage.get(organizationId) || []).filter(
      (u) => u.usageDate === dateKey,
    );

    const orgCostTodayUsd = Number(
      usageToday.reduce((sum, u) => sum + u.estimatedCostUsd, 0).toFixed(6),
    );

    return {
      agentMessagesToday: agentId
        ? msgs.filter((m) => m.senderId === agentId).length
        : 0,
      agentCallsToday: agentId
        ? calls.filter((c) => c.agentId === agentId).length
        : 0,
      orgMessagesToday: msgs.length,
      orgCallsToday: calls.length,
      orgCostTodayUsd,
    };
  }

  appendAuditLog(log: CommunicationAuditLog): CommunicationAuditLog {
    const key = log.organizationId;
    const list = this.auditLogs.get(key) || [];
    list.unshift(log);
    if (list.length > 500) list.length = 500;
    this.auditLogs.set(key, list);
    return log;
  }

  listAuditLogs(organizationId: string): CommunicationAuditLog[] {
    return this.auditLogs.get(organizationId) || [];
  }

  saveMission(mission: AutonomousMissionRun): AutonomousMissionRun {
    const key = mission.organizationId;
    const list = this.missions.get(key) || [];
    const idx = list.findIndex((m) => m.id === mission.id);
    if (idx >= 0) list[idx] = mission;
    else list.unshift(mission);
    this.missions.set(key, list);
    return mission;
  }

  getMissionById(
    organizationId: string,
    missionId: string,
  ): AutonomousMissionRun | null {
    const list = this.missions.get(organizationId) || [];
    return list.find((m) => m.id === missionId) || null;
  }

  listMissions(organizationId: string): AutonomousMissionRun[] {
    return this.missions.get(organizationId) || [];
  }

  computeDashboardMetrics(
    organizationId: string,
    filters?: {
      agentId?: string;
      channelType?: CommChannelType | 'all';
      sinceMs?: number;
    },
  ): CommunicationDashboardMetrics {
    const sinceMs = filters?.sinceMs ?? 0;
    const agentFilter = filters?.agentId && filters.agentId !== 'all' ? filters.agentId : null;
    const channelFilter =
      filters?.channelType && filters.channelType !== 'all'
        ? filters.channelType
        : null;

    const convs = this.listConversations(organizationId).filter((c) => {
      if (agentFilter && c.assignedAgentId !== agentFilter) return false;
      if (channelFilter && c.channelType !== channelFilter) return false;
      if (sinceMs && c.lastMessageAt < sinceMs) return false;
      return true;
    });
    const convIds = new Set(convs.map((c) => c.id));

    const msgs = this.listMessages(organizationId).filter((m) => {
      if (sinceMs && m.createdAt < sinceMs) return false;
      if (channelFilter && m.channelType !== channelFilter) return false;
      if (agentFilter && !convIds.has(m.conversationId) && m.senderId !== agentFilter) {
        return false;
      }
      return true;
    });

    const calls = this.listCalls(organizationId).filter((c) => {
      if (sinceMs && c.startedAt < sinceMs) return false;
      if (channelFilter === 'whatsapp') return false;
      if (agentFilter && c.agentId !== agentFilter) return false;
      return true;
    });

    const handoffs = this.listHandoffs(organizationId).filter((h) => {
      if (sinceMs && h.createdAt < sinceMs) return false;
      if (agentFilter && h.fromAgentId !== agentFilter) return false;
      return true;
    });

    const usage = this.listUsage(organizationId).filter((u) => {
      if (sinceMs && u.createdAt < sinceMs) return false;
      if (agentFilter && u.agentId !== agentFilter) return false;
      if (channelFilter === 'whatsapp' && u.channelType === 'voice') return false;
      if (channelFilter === 'voice' && u.channelType === 'whatsapp') return false;
      return true;
    });

    return {
      messagesReceived: msgs.filter((m) => m.direction === 'inbound').length,
      messagesSent: msgs.filter(
        (m) =>
          m.direction === 'outbound' &&
          m.deliveryStatus !== 'blocked' &&
          m.approvalStatus !== 'pending_approval',
      ).length,
      callsReceived: calls.filter((c) => c.direction === 'inbound').length,
      callsMade: calls.filter(
        (c) => c.direction === 'outbound' && c.status !== 'blocked',
      ).length,
      callsAnswered: calls.filter(
        (c) => c.status === 'completed' || c.status === 'in_progress' || c.status === 'transferred',
      ).length,
      callsTransferred: calls.filter((c) => c.status === 'transferred').length,
      resolvedByAi: convs.filter(
        (c) => c.status === 'completed' && c.assignedType === 'ai_agent',
      ).length,
      handedOffToHuman: handoffs.length,
      totalEstimatedCostUsd: Number(
        usage.reduce((s, u) => s + u.estimatedCostUsd, 0).toFixed(6),
      ),
      totalCallSeconds: calls.reduce((s, c) => s + (c.durationSeconds || 0), 0),
    };
  }

  getStateSnapshot(
    organizationId: string,
    filters?: {
      agentId?: string;
      channelType?: CommChannelType | 'all';
      sinceMs?: number;
    },
  ): CommunicationStateSnapshot {
    const conversations = this.listConversations(organizationId);
    const messagesByConversation: Record<string, CommunicationMessage[]> = {};
    for (const conv of conversations) {
      messagesByConversation[conv.id] = this.listMessages(organizationId, conv.id);
    }

    return {
      organizationId,
      integrationStatus: getTwilioIntegrationStatus(),
      metrics: this.computeDashboardMetrics(organizationId, filters),
      budgetPolicy: this.getBudgetPolicy(organizationId),
      agentConfigs: this.getAgentConfigs(organizationId),
      channels: this.listChannels(organizationId),
      conversations,
      messagesByConversation,
      calls: this.listCalls(organizationId),
      consents: this.listConsents(organizationId),
      templates: this.listTemplates(organizationId),
      handoffs: this.listHandoffs(organizationId),
      usageRecords: this.listUsage(organizationId),
      auditLogs: this.listAuditLogs(organizationId),
      missions: this.listMissions(organizationId),
    };
  }
}

export const sharedCommunicationStore = new CommunicationStore();
