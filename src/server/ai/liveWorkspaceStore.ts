import type {
  AgentExecutionStatus,
  AgentId,
  AgentMetrics,
  AiAgentRun,
  AiAuditLog,
  AiConversation,
  AiExecutionPolicy,
  AiMessage,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
  LivePlatformSnapshot,
} from '../../features/ai/types/ai.js';
import type { AiPersistenceRepository } from './supabaseContracts.js';

const HOUR_MS = 3600 * 1000;

/**
 * Repositório em tempo real para o workspace ativo do utilizador no OLHAR CRM.
 * Mantém estado vivo sincronizado diretamente da plataforma (Funil, Hoje, Agenda,
 * Lista, Definições e estado da base de dados) sem dados fictícios "[TESTE]".
 */
export class LiveWorkspaceRepository implements AiPersistenceRepository {
  readonly mode = 'live-workspace' as const;

  private workspaces = new Map<string, IsolatedOrgContext>();
  private snapshots = new Map<string, LivePlatformSnapshot>();
  private conversations: AiConversation[] = [];
  private messages: AiMessage[] = [];
  private runs: AiAgentRun[] = [];
  private auditLogs: AiAuditLog[] = [];
  private agentMetrics = new Map<AgentId, AgentMetrics>();

  async resolveOrgContext(
    organizationId: string,
    userId: string,
  ): Promise<IsolatedOrgContext | null> {
    if (!organizationId || !userId) return null;

    // Isolamento por workspace pessoal: user-<id> só aceita o utilizador correspondente
    if (organizationId.startsWith('user-') && organizationId !== `user-${userId}`) {
      return null;
    }

    const existing = this.workspaces.get(organizationId);
    if (existing) {
      if (existing.userId !== userId) return null;
      return existing;
    }

    const snap = this.snapshots.get(organizationId);
    const created: IsolatedOrgContext = {
      organizationId,
      organizationName: snap?.crmSettings?.sellerName
        ? `OLHAR CRM — ${snap.crmSettings.sellerName}`
        : 'OLHAR CRM',
      userId,
      userName: snap?.user?.name || userId,
      role: 'owner',
    };
    this.workspaces.set(organizationId, created);
    return created;
  }

  syncPlatformSnapshot(
    organizationId: string,
    userId: string,
    snapshot: LivePlatformSnapshot,
  ): void {
    if (!organizationId || !userId) return;
    if (organizationId.startsWith('user-') && organizationId !== `user-${userId}`) {
      return;
    }

    const normalizedLeads = snapshot.leads.map((l) => ({
      ...l,
      organizationId,
    }));

    this.snapshots.set(organizationId, {
      ...snapshot,
      syncedAt: Date.now(),
      leads: normalizedLeads,
    });

    this.workspaces.set(organizationId, {
      organizationId,
      organizationName: snapshot.crmSettings?.sellerName
        ? `OLHAR CRM — ${snapshot.crmSettings.sellerName}`
        : 'OLHAR CRM',
      userId,
      userName: snapshot.user?.name || userId,
      role: 'owner',
    });
  }

  getPlatformSnapshot(organizationId: string): LivePlatformSnapshot | null {
    return this.snapshots.get(organizationId) || null;
  }

  async getLeadsForOrg(organizationId: string): Promise<IsolatedLeadRecord[]> {
    return this.snapshots.get(organizationId)?.leads || [];
  }

  async getLeadForOrg(
    organizationId: string,
    leadId: string,
  ): Promise<IsolatedLeadRecord | null> {
    const leads = await this.getLeadsForOrg(organizationId);
    return leads.find((l) => String(l.id) === String(leadId)) || null;
  }

  async getMarketingForOrg(
    organizationId: string,
  ): Promise<IsolatedMarketingMetric[]> {
    // Sem tabela externa de investimento/anúncios configurada ainda:
    // devolve array vazio sem inventar spend/ROI, permitindo ao agente analisar
    // as origens reais de leads via LivePlatformSnapshot.
    void organizationId;
    return [];
  }

  async getFinanceForOrg(
    organizationId: string,
  ): Promise<IsolatedFinanceRecord[]> {
    const snap = this.snapshots.get(organizationId);
    if (!snap || snap.leads.length === 0) return [];

    const currency = snap.crmSettings?.currencySymbol || 'Kz';
    const wonValue = snap.funilSummary.wonValue;
    const activeForecast = snap.funilSummary.activePipelineValue;

    const records: IsolatedFinanceRecord[] = [];
    if (wonValue > 0) {
      records.push({
        id: `live-fin-won-${organizationId}`,
        organizationId,
        type: 'revenue',
        label: 'Negócios ganhos no Funil CRM',
        amount: wonValue,
        currency,
        periodLabel: 'Estado atual em tempo real',
      });
    }
    if (activeForecast > 0) {
      records.push({
        id: `live-fin-forecast-${organizationId}`,
        organizationId,
        type: 'forecast',
        label: 'Pipeline ativo em curso no Funil CRM',
        amount: activeForecast,
        currency,
        periodLabel: 'Estado atual em tempo real',
      });
    }
    return records;
  }

  async getPolicy(organizationId: string): Promise<AiExecutionPolicy> {
    return {
      id: `pol-live-${organizationId}`,
      organizationId,
      allowChat: true,
      allowAssistedMode: true,
      allowAutonomousMode: false,
      allowExternalActions: false,
      maxTokensPerRequest: 1600,
      maxRequestsPerHour: 180,
    };
  }

  async getConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<AiConversation | null> {
    return (
      this.conversations.find(
        (c) => c.organizationId === organizationId && c.id === conversationId,
      ) || null
    );
  }

  async listConversations(
    organizationId: string,
    userId: string,
  ): Promise<AiConversation[]> {
    return this.conversations
      .filter(
        (c) =>
          c.organizationId === organizationId &&
          c.userId === userId &&
          c.status === 'active',
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async saveConversation(conversation: AiConversation): Promise<void> {
    const idx = this.conversations.findIndex((c) => c.id === conversation.id);
    if (idx >= 0) {
      this.conversations[idx] = conversation;
    } else {
      this.conversations.unshift(conversation);
    }
  }

  async listMessages(
    organizationId: string,
    conversationId: string,
  ): Promise<AiMessage[]> {
    return this.messages
      .filter(
        (m) =>
          m.organizationId === organizationId &&
          m.conversationId === conversationId,
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  async saveMessage(message: AiMessage): Promise<void> {
    this.messages.push(message);
  }

  async findRunByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<AiAgentRun | null> {
    return (
      this.runs.find(
        (r) =>
          r.organizationId === organizationId &&
          r.idempotencyKey === idempotencyKey,
      ) || null
    );
  }

  async countRunsLastHour(organizationId: string, userId: string): Promise<number> {
    const oneHourAgo = Date.now() - HOUR_MS;
    return this.runs.filter(
      (r) =>
        r.organizationId === organizationId &&
        r.userId === userId &&
        r.createdAt >= oneHourAgo,
    ).length;
  }

  async saveRun(run: AiAgentRun): Promise<void> {
    this.runs.push(run);
  }

  recordAgentMetric(
    agentId: AgentId,
    status: AgentExecutionStatus,
    latencyMs: number,
  ): void {
    const prev = this.agentMetrics.get(agentId) || {
      totalRuns: 0,
      successRuns: 0,
      errorRuns: 0,
      refusedRuns: 0,
      avgLatencyMs: 0,
      lastRunAt: null,
    };
    const nextTotal = prev.totalRuns + 1;
    const isSuccess = status === 'completed' || status === 'awaiting_approval';
    const nextAvg = Math.round(
      (prev.avgLatencyMs * prev.totalRuns + latencyMs) / nextTotal,
    );

    this.agentMetrics.set(agentId, {
      totalRuns: nextTotal,
      successRuns: prev.successRuns + (isSuccess ? 1 : 0),
      errorRuns: prev.errorRuns + (status === 'error' ? 1 : 0),
      refusedRuns: prev.refusedRuns + (status === 'refused' ? 1 : 0),
      avgLatencyMs: nextAvg,
      lastRunAt: Date.now(),
    });
  }

  getAgentMetrics(agentId: AgentId): AgentMetrics {
    return (
      this.agentMetrics.get(agentId) || {
        totalRuns: 0,
        successRuns: 0,
        errorRuns: 0,
        refusedRuns: 0,
        avgLatencyMs: 0,
        lastRunAt: null,
      }
    );
  }

  async appendAuditLog(log: AiAuditLog): Promise<void> {
    this.auditLogs.unshift(log);
  }

  async listAuditLogs(organizationId: string): Promise<AiAuditLog[]> {
    return this.auditLogs.filter((l) => l.organizationId === organizationId);
  }
}

export const sharedLiveWorkspaceRepo = new LiveWorkspaceRepository();
