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
  ProductScope,
} from '../../features/communication/types/communication.js';
import type { AgentId } from '../../features/ai/types/ai.js';
import { OLHAR_AGENTS } from '../ai/agents/definitions.js';
import { getTwilioIntegrationStatus } from './twilioClient.js';
import { normalizePhoneE164 } from './twilioSecurity.js';

function scopeKey(organizationId: string, productScope: ProductScope): string {
  return `${organizationId}::${productScope}`;
}

export function todayDateKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function createDefaultAgentCommConfig(
  organizationId: string,
  productScope: ProductScope,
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
    productScope,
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
 * Mantém isolamento absoluto por (organizationId, productScope), garantindo
 * que OLHAR CRM e RedeAula CRM nunca misturam clientes, canais, conversas ou custos.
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

  getAgentConfigs(
    organizationId: string,
    productScope: ProductScope,
  ): AgentCommunicationConfig[] {
    const key = scopeKey(organizationId, productScope);
    let map = this.agentConfigs.get(key);
    if (!map) {
      map = new Map<AgentId, AgentCommunicationConfig>();
      for (const agent of OLHAR_AGENTS) {
        map.set(
          agent.id,
          createDefaultAgentCommConfig(organizationId, productScope, agent.id),
        );
      }
      this.agentConfigs.set(key, map);
    }
    return Array.from(map.values());
  }

  getAgentConfig(
    organizationId: string,
    productScope: ProductScope,
    agentId: AgentId,
  ): AgentCommunicationConfig {
    const list = this.getAgentConfigs(organizationId, productScope);
    return (
      list.find((c) => c.agentId === agentId) ||
      createDefaultAgentCommConfig(organizationId, productScope, agentId)
    );
  }

  upsertAgentConfig(config: AgentCommunicationConfig): AgentCommunicationConfig {
    const key = scopeKey(config.organizationId, config.productScope);
    this.getAgentConfigs(config.organizationId, config.productScope);
    const map = this.agentConfigs.get(key)!;
    const updated = { ...config, updatedAt: Date.now() };
    map.set(config.agentId, updated);
    return updated;
  }

  getBudgetPolicy(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationBudgetPolicy {
    const key = scopeKey(organizationId, productScope);
    let policy = this.budgetPolicies.get(key);
    if (!policy) {
      policy = {
        organizationId,
        productScope,
        dailyCostLimitUsd: 15,
        dailyMessageLimit: 250,
        dailyCallLimit: 50,
      };
      this.budgetPolicies.set(key, policy);
    }
    return policy;
  }

  setBudgetPolicy(policy: CommunicationBudgetPolicy): CommunicationBudgetPolicy {
    const key = scopeKey(policy.organizationId, policy.productScope);
    this.budgetPolicies.set(key, { ...policy });
    return policy;
  }

  listChannels(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationChannel[] {
    return this.channels.get(scopeKey(organizationId, productScope)) || [];
  }

  upsertChannel(channel: CommunicationChannel): CommunicationChannel {
    const key = scopeKey(channel.organizationId, channel.productScope);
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

  listConsents(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationConsent[] {
    return this.consents.get(scopeKey(organizationId, productScope)) || [];
  }

  getConsentByPhone(
    organizationId: string,
    productScope: ProductScope,
    phoneRaw: string,
  ): CommunicationConsent | null {
    const phoneE164 = normalizePhoneE164(phoneRaw);
    if (!phoneE164) return null;
    return (
      this.listConsents(organizationId, productScope).find(
        (c) => normalizePhoneE164(c.phoneE164) === phoneE164,
      ) || null
    );
  }

  upsertConsent(consent: CommunicationConsent): CommunicationConsent {
    const key = scopeKey(consent.organizationId, consent.productScope);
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

  listTemplates(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationTemplate[] {
    return this.templates.get(scopeKey(organizationId, productScope)) || [];
  }

  upsertTemplate(tpl: CommunicationTemplate): CommunicationTemplate {
    const key = scopeKey(tpl.organizationId, tpl.productScope);
    const list = this.templates.get(key) || [];
    const idx = list.findIndex((t) => t.id === tpl.id);
    if (idx >= 0) list[idx] = tpl;
    else list.unshift(tpl);
    this.templates.set(key, list);
    return tpl;
  }

  listConversations(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationConversation[] {
    return [...(this.conversations.get(scopeKey(organizationId, productScope)) || [])].sort(
      (a, b) => b.lastMessageAt - a.lastMessageAt,
    );
  }

  getConversationById(
    organizationId: string,
    productScope: ProductScope,
    conversationId: string,
  ): CommunicationConversation | null {
    return (
      this.listConversations(organizationId, productScope).find(
        (c) => c.id === conversationId,
      ) || null
    );
  }

  findConversationByPhone(
    organizationId: string,
    productScope: ProductScope,
    channelType: CommChannelType,
    phoneRaw: string,
  ): CommunicationConversation | null {
    const target = normalizePhoneE164(phoneRaw);
    if (!target) return null;
    return (
      this.listConversations(organizationId, productScope).find(
        (c) =>
          c.channelType === channelType &&
          normalizePhoneE164(c.contactPhoneE164) === target &&
          c.status !== 'completed',
      ) || null
    );
  }

  saveConversation(conv: CommunicationConversation): CommunicationConversation {
    const key = scopeKey(conv.organizationId, conv.productScope);
    const list = this.conversations.get(key) || [];
    const idx = list.findIndex((c) => c.id === conv.id);
    if (idx >= 0) list[idx] = conv;
    else list.unshift(conv);
    this.conversations.set(key, list);
    return conv;
  }

  listMessages(
    organizationId: string,
    productScope: ProductScope,
    conversationId?: string,
  ): CommunicationMessage[] {
    const all = this.messages.get(scopeKey(organizationId, productScope)) || [];
    const filtered = conversationId
      ? all.filter((m) => m.conversationId === conversationId)
      : all;
    return [...filtered].sort((a, b) => a.createdAt - b.createdAt);
  }

  findMessageByExternalId(
    organizationId: string,
    productScope: ProductScope,
    externalMessageId: string,
  ): CommunicationMessage | null {
    if (!externalMessageId) return null;
    const all = this.messages.get(scopeKey(organizationId, productScope)) || [];
    return (
      all.find((m) => m.externalMessageId === externalMessageId) || null
    );
  }

  getMessageById(
    organizationId: string,
    productScope: ProductScope,
    messageId: string,
  ): CommunicationMessage | null {
    const all = this.messages.get(scopeKey(organizationId, productScope)) || [];
    return all.find((m) => m.id === messageId) || null;
  }

  saveMessage(msg: CommunicationMessage): CommunicationMessage {
    const key = scopeKey(msg.organizationId, msg.productScope);
    const list = this.messages.get(key) || [];
    const idx = list.findIndex((m) => m.id === msg.id);
    if (idx >= 0) list[idx] = msg;
    else list.push(msg);
    this.messages.set(key, list);
    return msg;
  }

  listCalls(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationCall[] {
    return [...(this.calls.get(scopeKey(organizationId, productScope)) || [])].sort(
      (a, b) => b.startedAt - a.startedAt,
    );
  }

  findCallByExternalSid(
    organizationId: string,
    productScope: ProductScope,
    callSid: string,
  ): CommunicationCall | null {
    if (!callSid) return null;
    return (
      this.listCalls(organizationId, productScope).find(
        (c) => c.externalCallSid === callSid,
      ) || null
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
    const key = scopeKey(call.organizationId, call.productScope);
    const list = this.calls.get(key) || [];
    const idx = list.findIndex((c) => c.id === call.id);
    if (idx >= 0) list[idx] = call;
    else list.unshift(call);
    this.calls.set(key, list);
    return call;
  }

  listHandoffs(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationHandoff[] {
    return [...(this.handoffs.get(scopeKey(organizationId, productScope)) || [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  saveHandoff(handoff: CommunicationHandoff): CommunicationHandoff {
    const key = scopeKey(handoff.organizationId, handoff.productScope);
    const list = this.handoffs.get(key) || [];
    const idx = list.findIndex((h) => h.id === handoff.id);
    if (idx >= 0) list[idx] = handoff;
    else list.unshift(handoff);
    this.handoffs.set(key, list);
    return handoff;
  }

  listUsage(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationUsageRecord[] {
    return [...(this.usage.get(scopeKey(organizationId, productScope)) || [])].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  recordUsage(rec: CommunicationUsageRecord): CommunicationUsageRecord {
    const key = scopeKey(rec.organizationId, rec.productScope);
    const list = this.usage.get(key) || [];
    list.unshift(rec);
    this.usage.set(key, list);
    return rec;
  }

  getDailyStats(
    organizationId: string,
    productScope: ProductScope,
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

    const msgs = (this.messages.get(scopeKey(organizationId, productScope)) || []).filter(
      (m) =>
        m.direction === 'outbound' &&
        m.deliveryStatus !== 'blocked' &&
        m.approvalStatus !== 'pending_approval' &&
        m.createdAt >= startOfDay,
    );
    const calls = (this.calls.get(scopeKey(organizationId, productScope)) || []).filter(
      (c) =>
        c.direction === 'outbound' &&
        c.status !== 'blocked' &&
        c.startedAt >= startOfDay,
    );
    const usageToday = (this.usage.get(scopeKey(organizationId, productScope)) || []).filter(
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
    const key = scopeKey(log.organizationId, log.productScope);
    const list = this.auditLogs.get(key) || [];
    list.unshift(log);
    if (list.length > 500) list.length = 500;
    this.auditLogs.set(key, list);
    return log;
  }

  listAuditLogs(
    organizationId: string,
    productScope: ProductScope,
  ): CommunicationAuditLog[] {
    return this.auditLogs.get(scopeKey(organizationId, productScope)) || [];
  }

  saveMission(mission: AutonomousMissionRun): AutonomousMissionRun {
    const key = scopeKey(mission.organizationId, mission.productScope);
    const list = this.missions.get(key) || [];
    const idx = list.findIndex((m) => m.id === mission.id);
    if (idx >= 0) list[idx] = mission;
    else list.unshift(mission);
    this.missions.set(key, list);
    return mission;
  }

  getMissionById(
    organizationId: string,
    productScope: ProductScope,
    missionId: string,
  ): AutonomousMissionRun | null {
    const list = this.missions.get(scopeKey(organizationId, productScope)) || [];
    return list.find((m) => m.id === missionId) || null;
  }

  listMissions(
    organizationId: string,
    productScope: ProductScope,
  ): AutonomousMissionRun[] {
    return this.missions.get(scopeKey(organizationId, productScope)) || [];
  }

  computeDashboardMetrics(
    organizationId: string,
    productScope: ProductScope,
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

    const convs = this.listConversations(organizationId, productScope).filter((c) => {
      if (agentFilter && c.assignedAgentId !== agentFilter) return false;
      if (channelFilter && c.channelType !== channelFilter) return false;
      if (sinceMs && c.lastMessageAt < sinceMs) return false;
      return true;
    });
    const convIds = new Set(convs.map((c) => c.id));

    const msgs = this.listMessages(organizationId, productScope).filter((m) => {
      if (sinceMs && m.createdAt < sinceMs) return false;
      if (channelFilter && m.channelType !== channelFilter) return false;
      if (agentFilter && !convIds.has(m.conversationId) && m.senderId !== agentFilter) {
        return false;
      }
      return true;
    });

    const calls = this.listCalls(organizationId, productScope).filter((c) => {
      if (sinceMs && c.startedAt < sinceMs) return false;
      if (channelFilter === 'whatsapp') return false;
      if (agentFilter && c.agentId !== agentFilter) return false;
      return true;
    });

    const handoffs = this.listHandoffs(organizationId, productScope).filter((h) => {
      if (sinceMs && h.createdAt < sinceMs) return false;
      if (agentFilter && h.fromAgentId !== agentFilter) return false;
      return true;
    });

    const usage = this.listUsage(organizationId, productScope).filter((u) => {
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
    productScope: ProductScope,
    filters?: {
      agentId?: string;
      channelType?: CommChannelType | 'all';
      sinceMs?: number;
    },
  ): CommunicationStateSnapshot {
    const conversations = this.listConversations(organizationId, productScope);
    const messagesByConversation: Record<string, CommunicationMessage[]> = {};
    for (const conv of conversations) {
      messagesByConversation[conv.id] = this.listMessages(
        organizationId,
        productScope,
        conv.id,
      );
    }

    return {
      organizationId,
      productScope,
      integrationStatus: getTwilioIntegrationStatus(),
      metrics: this.computeDashboardMetrics(organizationId, productScope, filters),
      budgetPolicy: this.getBudgetPolicy(organizationId, productScope),
      agentConfigs: this.getAgentConfigs(organizationId, productScope),
      channels: this.listChannels(organizationId, productScope),
      conversations,
      messagesByConversation,
      calls: this.listCalls(organizationId, productScope),
      consents: this.listConsents(organizationId, productScope),
      templates: this.listTemplates(organizationId, productScope),
      handoffs: this.listHandoffs(organizationId, productScope),
      usageRecords: this.listUsage(organizationId, productScope),
      auditLogs: this.listAuditLogs(organizationId, productScope),
      missions: this.listMissions(organizationId, productScope),
    };
  }
}

export const sharedCommunicationStore = new CommunicationStore();
