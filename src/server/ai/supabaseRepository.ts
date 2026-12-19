import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  AgentExecutionStatus,
  AgentId,
  AgentMetrics,
  AiAgentRun,
  AiAuditLog,
  AiConversation,
  AiExecutionPolicy,
  AiMessage,
  ExecutionMode,
  InputChannel,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
  LivePlatformSnapshot,
  OrgRole,
  ProviderOrigin,
} from '../../features/ai/types/ai.js';
import { sharedLiveWorkspaceRepo } from './liveWorkspaceStore.js';
import { getSupabaseAdminClient } from '../auth/supabaseAdmin.js';
import type {
  AiPersistenceRepository,
  ContractProductScope,
  SupabaseAiAgentRunRow,
  SupabaseAiAuditLogRow,
  SupabaseAiConversationRow,
  SupabaseAiExecutionPolicyRow,
  SupabaseAiMessageRow,
} from './supabaseContracts.js';

export class SupabasePersistenceError extends Error {
  readonly code: string;

  constructor(message: string, code = 'SUPABASE_PERSISTENCE_ERROR') {
    super(message);
    this.code = code;
  }
}

function throwIfError(
  error: { message: string; code?: string } | null,
  context: string,
): void {
  if (error) {
    throw new SupabasePersistenceError(
      `Falha na persistência Supabase (${context}): ${error.message}`,
      error.code || 'SUPABASE_QUERY_FAILED',
    );
  }
}

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message || '')
  );
}

export class SupabaseAiRepository implements AiPersistenceRepository {
  readonly mode = 'supabase' as const;
  private client: SupabaseClient;
  private adminClient: SupabaseClient | null;
  private productScope: ContractProductScope;
  private runtimeMetrics = new Map<AgentId, AgentMetrics>();
  private snapshots = new Map<string, LivePlatformSnapshot>();
  private agentUuidCache = new Map<string, string>();

  constructor(
    client: SupabaseClient,
    adminClient?: SupabaseClient | null,
    productScope: ContractProductScope = 'olhar-crm',
  ) {
    this.client = client;
    this.adminClient = adminClient ?? null;
    this.productScope = productScope;
  }

  private get serverPrivilegedClient(): SupabaseClient {
    return this.adminClient || getSupabaseAdminClient() || this.client;
  }

  private async resolveAgentUuid(
    organizationId: string,
    slug: AgentId,
  ): Promise<string | null> {
    if (!organizationId || organizationId.startsWith('user-')) return null;
    const cacheKey = `${organizationId}:${this.productScope}:${slug}`;
    const cached = this.agentUuidCache.get(cacheKey);
    if (cached) return cached;

    try {
      const { data, error } = await this.client
        .from('ai_agents')
        .select('id')
        .eq('organization_id', organizationId)
        .eq('product_scope', this.productScope)
        .eq('slug', slug)
        .maybeSingle();

      if (error || !data?.id) return null;
      const uuid = String(data.id);
      this.agentUuidCache.set(cacheKey, uuid);
      return uuid;
    } catch {
      return null;
    }
  }

  static createForUserJwt(params: {
    supabaseUrl: string;
    supabaseAnonKey: string;
    userJwt: string;
    adminClient?: SupabaseClient | null;
    productScope?: ContractProductScope;
  }): SupabaseAiRepository {
    const client = createClient(params.supabaseUrl, params.supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      global: {
        headers: {
          Authorization: `Bearer ${params.userJwt}`,
        },
      },
    });
    return new SupabaseAiRepository(
      client,
      params.adminClient ?? getSupabaseAdminClient(),
      params.productScope ?? 'olhar-crm',
    );
  }

  syncPlatformSnapshot(
    organizationId: string,
    _userId: string,
    snapshot: LivePlatformSnapshot,
  ): void {
    this.snapshots.set(organizationId, {
      ...snapshot,
      syncedAt: Date.now(),
    });
  }

  getPlatformSnapshot(organizationId: string): LivePlatformSnapshot | null {
    return this.snapshots.get(organizationId) || null;
  }

  async resolveOrgContext(
    organizationId: string,
    userId: string,
  ): Promise<IsolatedOrgContext | null> {
    if (!organizationId || !userId) return null;

    if (organizationId.startsWith('user-') && organizationId !== `user-${userId}`) {
      return null;
    }

    if (organizationId === 'default' || organizationId.startsWith('user-')) {
      const { data: memberships, error: memErr } = await this.client
        .from('organization_members')
        .select('organization_id, user_id, role, status, display_name')
        .eq('user_id', userId)
        .eq('status', 'active')
        .limit(10);

      if (memErr && !isMissingRelationError(memErr)) {
        throwIfError(memErr, 'organization_members_lookup');
      }

      if (!memErr && memberships && memberships.length > 0) {
        let chosen = memberships[0];
        const { data: profileData } = await this.client
          .from('profiles')
          .select('default_organization_id, full_name')
          .eq('id', userId)
          .maybeSingle();

        if (profileData?.default_organization_id) {
          const matched = memberships.find(
            (m) => String(m.organization_id) === String(profileData.default_organization_id),
          );
          if (matched) chosen = matched;
        }

        const { data: org, error: orgErr } = await this.client
          .from('organizations')
          .select('id, name')
          .eq('id', chosen.organization_id)
          .maybeSingle();

        if (!orgErr && org) {
          return {
            organizationId: String(org.id),
            organizationName: String(org.name || 'Organização'),
            userId: String(chosen.user_id),
            userName: String(
              chosen.display_name || profileData?.full_name || userId,
            ),
            role: (chosen.role as OrgRole) || 'agent',
          };
        }
      }

      return null;
    }

    const { data: membership, error: memberErr } = await this.client
      .from('organization_members')
      .select('organization_id, user_id, role, status, display_name')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();

    throwIfError(memberErr, 'organization_members');
    if (!membership) return null;

    const { data: org, error: orgErr } = await this.client
      .from('organizations')
      .select('id, name')
      .eq('id', organizationId)
      .maybeSingle();

    throwIfError(orgErr, 'organizations');
    if (!org) return null;

    return {
      organizationId: String(org.id),
      organizationName: String(org.name || 'Organização'),
      userId: String(membership.user_id),
      userName: String(membership.display_name || userId),
      role: (membership.role as OrgRole) || 'agent',
    };
  }

  async getLeadsForOrg(organizationId: string): Promise<IsolatedLeadRecord[]> {
    const isPersonal = organizationId.startsWith('user-');
    const filterCol = isPersonal ? 'user_id' : 'organization_id';
    const filterVal = isPersonal
      ? organizationId.slice('user-'.length)
      : organizationId;

    const [{ data: leadRows, error: leadsErr }, { data: eventRows, error: evErr }] =
      await Promise.all([
        this.client
          .from('leads')
          .select('*')
          .eq(filterCol, filterVal)
          .eq('product_scope', this.productScope)
          .order('updated_at', { ascending: false })
          .limit(100),
        this.client
          .from('lead_events')
          .select('*')
          .eq(filterCol, filterVal)
          .order('t', { ascending: true })
          .limit(500),
      ]);

    throwIfError(leadsErr, 'leads');
    throwIfError(evErr, 'lead_events');

    const eventsByLead = new Map<string, IsolatedLeadRecord['events']>();
    for (const ev of eventRows || []) {
      const lid = String(ev.lead_id);
      const list = eventsByLead.get(lid) || [];
      list.push({
        id: String(ev.id),
        t: Number(ev.t),
        type: String(ev.type),
        res: String(ev.res),
        note: String(ev.note || ''),
        appt: ev.appt !== null && ev.appt !== undefined ? Number(ev.appt) : null,
      });
      eventsByLead.set(lid, list);
    }

    return (leadRows || []).map((row) => ({
      id: String(row.id),
      organizationId: String(row.organization_id || organizationId),
      name: String(row.name),
      contact: String(row.contact || ''),
      phone: String(row.phone || ''),
      email: row.email ? String(row.email) : undefined,
      product: String(row.product || ''),
      stage: String(row.stage || 'Novo lead'),
      source: String(row.source || ''),
      estimatedValue:
        row.estimated_value !== null && row.estimated_value !== undefined
          ? Number(row.estimated_value)
          : undefined,
      generalNotes: row.general_notes ? String(row.general_notes) : undefined,
      nextActionLabel: row.next_label ? String(row.next_label) : undefined,
      nextActionTopic: row.next_topic ? String(row.next_topic) : undefined,
      nextActionAt:
        row.next_t !== null && row.next_t !== undefined
          ? Number(row.next_t)
          : null,
      events: eventsByLead.get(String(row.id)) || [],
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    }));
  }

  async getLeadForOrg(
    organizationId: string,
    leadId: string,
  ): Promise<IsolatedLeadRecord | null> {
    const isPersonal = organizationId.startsWith('user-');
    const filterCol = isPersonal ? 'user_id' : 'organization_id';
    const filterVal = isPersonal
      ? organizationId.slice('user-'.length)
      : organizationId;

    const [{ data: row, error: leadErr }, { data: eventRows, error: evErr }] =
      await Promise.all([
        this.client
          .from('leads')
          .select('*')
          .eq(filterCol, filterVal)
          .eq('product_scope', this.productScope)
          .eq('id', leadId)
          .maybeSingle(),
        this.client
          .from('lead_events')
          .select('*')
          .eq(filterCol, filterVal)
          .eq('lead_id', leadId)
          .order('t', { ascending: true }),
      ]);

    throwIfError(leadErr, 'lead_single');
    throwIfError(evErr, 'lead_events_single');
    if (!row) return null;

    return {
      id: String(row.id),
      organizationId: String(row.organization_id || organizationId),
      name: String(row.name),
      contact: String(row.contact || ''),
      phone: String(row.phone || ''),
      email: row.email ? String(row.email) : undefined,
      product: String(row.product || ''),
      stage: String(row.stage || 'Novo lead'),
      source: String(row.source || ''),
      estimatedValue:
        row.estimated_value !== null && row.estimated_value !== undefined
          ? Number(row.estimated_value)
          : undefined,
      generalNotes: row.general_notes ? String(row.general_notes) : undefined,
      nextActionLabel: row.next_label ? String(row.next_label) : undefined,
      nextActionTopic: row.next_topic ? String(row.next_topic) : undefined,
      nextActionAt:
        row.next_t !== null && row.next_t !== undefined
          ? Number(row.next_t)
          : null,
      events: (eventRows || []).map((ev) => ({
        id: String(ev.id),
        t: Number(ev.t),
        type: String(ev.type),
        res: String(ev.res),
        note: String(ev.note || ''),
        appt: ev.appt !== null && ev.appt !== undefined ? Number(ev.appt) : null,
      })),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  async getMarketingForOrg(
    _organizationId: string,
  ): Promise<IsolatedMarketingMetric[]> {
    return [];
  }

  async getFinanceForOrg(
    organizationId: string,
  ): Promise<IsolatedFinanceRecord[]> {
    const leads = await this.getLeadsForOrg(organizationId);
    const currency =
      this.snapshots.get(organizationId)?.crmSettings?.currencySymbol || 'Kz';
    const wonValue = leads
      .filter((l) => l.stage === 'Ganho')
      .reduce((sum, l) => sum + (l.estimatedValue || 0), 0);
    const activeForecast = leads
      .filter((l) => l.stage !== 'Ganho' && l.stage !== 'Perdido')
      .reduce((sum, l) => sum + (l.estimatedValue || 0), 0);

    if (wonValue === 0 && activeForecast === 0) return [];

    const records: IsolatedFinanceRecord[] = [];
    if (wonValue > 0) {
      records.push({
        id: `fin-won-${organizationId}`,
        organizationId,
        type: 'revenue',
        label: 'Negócios ganhos no CRM',
        amount: wonValue,
        currency,
        periodLabel: 'Acumulado CRM',
      });
    }
    if (activeForecast > 0) {
      records.push({
        id: `fin-forecast-${organizationId}`,
        organizationId,
        type: 'forecast',
        label: 'Pipeline ativo em negociação',
        amount: activeForecast,
        currency,
        periodLabel: 'Pipeline atual',
      });
    }
    return records;
  }

  async isAgentAssignedToUser(
    organizationId: string,
    userId: string,
    agentId: AgentId,
  ): Promise<boolean> {
    if (organizationId.startsWith('user-')) return true;
    const { data, error } = await this.client
      .from('ai_agent_assignments')
      .select('can_use')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('user_id', userId)
      .eq('agent_id', agentId)
      .maybeSingle();

    if (isMissingRelationError(error)) return true;
    throwIfError(error, 'ai_agent_assignments');
    if (!data) return true;
    return Boolean(data.can_use);
  }

  async getPolicy(organizationId: string): Promise<AiExecutionPolicy> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.getPolicy(organizationId);
    }
    const { data, error } = await this.client
      .from('ai_execution_policies')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('is_default', true)
      .maybeSingle();

    if (error && /product_scope/i.test(error.message || '')) {
      const legacy = await this.client
        .from('ai_execution_policies')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('is_default', true)
        .maybeSingle();
      throwIfError(legacy.error, 'ai_execution_policies');
      const legacyRow = legacy.data as SupabaseAiExecutionPolicyRow | null;
      if (legacyRow) {
        return {
          id: legacyRow.id,
          organizationId: legacyRow.organization_id,
          allowChat: Boolean(legacyRow.allow_chat),
          allowAssistedMode: Boolean(legacyRow.allow_assisted ?? true),
          allowAutonomousMode: false,
          allowExternalActions: false,
          maxTokensPerRequest: Number(legacyRow.max_tokens_per_request || 1400),
          maxRequestsPerHour: Number(legacyRow.max_requests_per_user_hour || 120),
        };
      }
    } else {
      throwIfError(error, 'ai_execution_policies');
    }
    const row = data as SupabaseAiExecutionPolicyRow | null;
    if (!row) {
      return {
        id: `pol-default-${organizationId}`,
        organizationId,
        allowChat: true,
        allowAssistedMode: true,
        allowAutonomousMode: false,
        allowExternalActions: false,
        maxTokensPerRequest: 1400,
        maxRequestsPerHour: 120,
      };
    }

    return {
      id: row.id,
      organizationId: row.organization_id,
      allowChat: Boolean(row.allow_chat),
      allowAssistedMode: Boolean(row.allow_assisted ?? true),
      allowAutonomousMode: false,
      allowExternalActions: false,
      maxTokensPerRequest: Number(row.max_tokens_per_request || 1400),
      maxRequestsPerHour: Number(row.max_requests_per_user_hour || 120),
    };
  }

  async getConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<AiConversation | null> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.getConversation(organizationId, conversationId);
    }
    const { data, error } = await this.client
      .from('ai_conversations')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('id', conversationId)
      .maybeSingle();

    throwIfError(error, 'ai_conversations_get');
    if (!data) return null;
    const row = data as SupabaseAiConversationRow;
    return {
      id: row.id,
      organizationId: row.organization_id,
      userId: row.user_id,
      title: row.title,
      activeAgentId: (row.agent_id as AgentId) || 'olhar-orchestrator',
      mode: row.mode,
      leadId: row.lead_id,
      status: row.status,
      createdAt: new Date(row.created_at).getTime(),
      updatedAt: new Date(row.updated_at).getTime(),
    };
  }

  async listConversations(
    organizationId: string,
    userId: string,
  ): Promise<AiConversation[]> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.listConversations(organizationId, userId);
    }
    const { data, error } = await this.client
      .from('ai_conversations')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('updated_at', { ascending: false })
      .limit(50);

    throwIfError(error, 'ai_conversations_list');
    return ((data || []) as SupabaseAiConversationRow[]).map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      userId: row.user_id,
      title: row.title,
      activeAgentId: (row.agent_id as AgentId) || 'olhar-orchestrator',
      mode: row.mode,
      leadId: row.lead_id,
      status: row.status,
      createdAt: new Date(row.created_at).getTime(),
      updatedAt: new Date(row.updated_at).getTime(),
    }));
  }

  async saveConversation(conversation: AiConversation): Promise<void> {
    if (conversation.organizationId.startsWith('user-')) {
      await sharedLiveWorkspaceRepo.saveConversation(conversation);
      return;
    }
    const agentUuid = await this.resolveAgentUuid(
      conversation.organizationId,
      conversation.activeAgentId,
    );
    const row: SupabaseAiConversationRow = {
      id: conversation.id,
      organization_id: conversation.organizationId,
      product_scope: this.productScope,
      user_id: conversation.userId,
      agent_id: conversation.activeAgentId,
      ...(agentUuid ? { agent_uuid: agentUuid } : {}),
      lead_id: conversation.leadId ?? null,
      title: conversation.title,
      mode: conversation.mode,
      status: conversation.status,
      last_message_at: new Date(conversation.updatedAt).toISOString(),
      created_at: new Date(conversation.createdAt).toISOString(),
      updated_at: new Date(conversation.updatedAt).toISOString(),
    };
    const { error } = await this.client.from('ai_conversations').upsert(row);
    throwIfError(error, 'ai_conversations_save');
  }

  async listMessages(
    organizationId: string,
    conversationId: string,
  ): Promise<AiMessage[]> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.listMessages(organizationId, conversationId);
    }
    const { data, error } = await this.client
      .from('ai_messages')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true });

    throwIfError(error, 'ai_messages_list');
    return ((data || []) as SupabaseAiMessageRow[]).map((row) => {
      const meta = (row.metadata || {}) as Record<string, unknown>;
      return {
        id: row.id,
        organizationId: row.organization_id,
        conversationId: row.conversation_id,
        userId: row.user_id || '',
        role: row.role,
        content: row.content,
        agentId: (meta.agentId as AgentId) || 'olhar-orchestrator',
        mode: (meta.mode as ExecutionMode) || 'manual',
        participatingAgents: Array.isArray(meta.participatingAgents)
          ? (meta.participatingAgents as AgentId[])
          : [],
        specialistOutputs: Array.isArray(meta.specialistOutputs)
          ? (meta.specialistOutputs as AiMessage['specialistOutputs'])
          : undefined,
        providerOrigin: meta.providerOrigin as ProviderOrigin | undefined,
        model: row.model || undefined,
        status: (meta.status as AgentExecutionStatus) || 'completed',
        inputChannel: (meta.inputChannel as InputChannel) || 'text',
        processingTimeMs:
          typeof meta.processingTimeMs === 'number'
            ? meta.processingTimeMs
            : undefined,
        errorMessage:
          typeof meta.errorMessage === 'string' ? meta.errorMessage : undefined,
        createdAt: new Date(row.created_at).getTime(),
      };
    });
  }

  async saveMessage(message: AiMessage): Promise<void> {
    if (message.organizationId.startsWith('user-')) {
      await sharedLiveWorkspaceRepo.saveMessage(message);
      return;
    }
    const row: SupabaseAiMessageRow = {
      id: message.id,
      organization_id: message.organizationId,
      product_scope: this.productScope,
      conversation_id: message.conversationId,
      user_id: message.userId,
      role: message.role,
      content: message.content,
      model: message.model ?? null,
      tokens_prompt: null,
      tokens_completion: null,
      metadata: {
        agentId: message.agentId,
        mode: message.mode,
        participatingAgents: message.participatingAgents,
        specialistOutputs: message.specialistOutputs,
        providerOrigin: message.providerOrigin,
        status: message.status,
        inputChannel: message.inputChannel ?? 'text',
        processingTimeMs: message.processingTimeMs,
        errorMessage: message.errorMessage,
      },
      created_at: new Date(message.createdAt).toISOString(),
    };
    const { error } = await this.client.from('ai_messages').insert(row);
    throwIfError(error, 'ai_messages_save');
  }

  async findRunByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<AiAgentRun | null> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.findRunByIdempotencyKey(
        organizationId,
        idempotencyKey,
      );
    }
    const { data, error } = await this.client
      .from('ai_agent_runs')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    throwIfError(error, 'ai_agent_runs_idempotency');
    if (!data) return null;
    const row = data as SupabaseAiAgentRunRow;
    return {
      id: row.id,
      organizationId: row.organization_id,
      conversationId: row.conversation_id || '',
      messageId: row.message_id || '',
      agentId: (row.agent_id as AgentId) || 'olhar-orchestrator',
      userId: row.user_id,
      idempotencyKey: row.idempotency_key,
      providerOrigin: (row.provider as ProviderOrigin) || 'openai',
      model: row.model,
      status: row.status,
      tokensIn: row.tokens_in,
      tokensOut: row.tokens_out,
      latencyMs: row.latency_ms ?? 0,
      errorMessage: row.error_message || undefined,
      createdAt: new Date(row.created_at).getTime(),
    };
  }

  async countRunsLastHour(
    organizationId: string,
    userId: string,
  ): Promise<number> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.countRunsLastHour(organizationId, userId);
    }
    const oneHourAgoIso = new Date(Date.now() - 3600 * 1000).toISOString();
    const { count, error } = await this.client
      .from('ai_agent_runs')
      .select('id', { count: 'exact', head: true })
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .eq('user_id', userId)
      .gte('created_at', oneHourAgoIso);

    throwIfError(error, 'ai_agent_runs_count');
    return count ?? 0;
  }

  async saveRun(run: AiAgentRun): Promise<void> {
    if (run.organizationId.startsWith('user-')) {
      await sharedLiveWorkspaceRepo.saveRun(run);
      return;
    }
    const agentUuid = await this.resolveAgentUuid(run.organizationId, run.agentId);
    const row: SupabaseAiAgentRunRow = {
      id: run.id,
      organization_id: run.organizationId,
      product_scope: this.productScope,
      conversation_id: run.conversationId,
      message_id: run.messageId,
      agent_id: run.agentId,
      ...(agentUuid ? { agent_uuid: agentUuid } : {}),
      user_id: run.userId,
      idempotency_key: run.idempotencyKey,
      provider: run.providerOrigin,
      model: run.model,
      status: run.status,
      tokens_in: run.tokensIn,
      tokens_out: run.tokensOut,
      latency_ms: run.latencyMs,
      error_message: run.errorMessage ?? null,
      created_at: new Date(run.createdAt).toISOString(),
    };
    const { error } = await this.serverPrivilegedClient
      .from('ai_agent_runs')
      .insert(row);
    throwIfError(error, 'ai_agent_runs_save');
  }

  recordAgentMetric(
    agentId: AgentId,
    status: AgentExecutionStatus,
    latencyMs: number,
  ): void {
    const prev = this.runtimeMetrics.get(agentId) || {
      totalRuns: 0,
      successRuns: 0,
      errorRuns: 0,
      refusedRuns: 0,
      avgLatencyMs: 0,
      lastRunAt: null,
    };
    const nextTotal = prev.totalRuns + 1;
    const isSuccess = status === 'completed' || status === 'awaiting_approval';
    this.runtimeMetrics.set(agentId, {
      totalRuns: nextTotal,
      successRuns: prev.successRuns + (isSuccess ? 1 : 0),
      errorRuns: prev.errorRuns + (status === 'error' ? 1 : 0),
      refusedRuns: prev.refusedRuns + (status === 'refused' ? 1 : 0),
      avgLatencyMs: Math.round(
        (prev.avgLatencyMs * prev.totalRuns + latencyMs) / nextTotal,
      ),
      lastRunAt: Date.now(),
    });
  }

  getAgentMetrics(agentId: AgentId): AgentMetrics {
    return (
      this.runtimeMetrics.get(agentId) || {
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
    if (log.organizationId.startsWith('user-')) {
      await sharedLiveWorkspaceRepo.appendAuditLog(log);
      return;
    }
    const agentUuid = await this.resolveAgentUuid(log.organizationId, log.agentId);
    const row: SupabaseAiAuditLogRow = {
      id: log.id,
      organization_id: log.organizationId,
      product_scope: this.productScope,
      actor_user_id: log.actorUserId,
      actor_role: log.actorRole,
      agent_id: log.agentId,
      ...(agentUuid ? { agent_uuid: agentUuid } : {}),
      run_id: log.runId ?? null,
      action: log.action,
      resource_type: log.resourceType,
      resource_id: log.resourceId ?? null,
      decision: log.decision,
      metadata: {
        reason: log.reason,
      },
      created_at: new Date(log.createdAt).toISOString(),
    };
    const { error } = await this.serverPrivilegedClient
      .from('ai_audit_logs')
      .insert(row);
    throwIfError(error, 'ai_audit_logs_insert');
  }

  async listAuditLogs(organizationId: string): Promise<AiAuditLog[]> {
    if (organizationId.startsWith('user-')) {
      return sharedLiveWorkspaceRepo.listAuditLogs(organizationId);
    }
    const { data, error } = await this.client
      .from('ai_audit_logs')
      .select('*')
      .eq('organization_id', organizationId)
      .eq('product_scope', this.productScope)
      .order('created_at', { ascending: false })
      .limit(100);

    throwIfError(error, 'ai_audit_logs_list');
    return ((data || []) as SupabaseAiAuditLogRow[]).map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      actorUserId: row.actor_user_id || '',
      actorRole: (row.actor_role as OrgRole) || 'agent',
      agentId: (row.agent_id as AgentId) || 'olhar-orchestrator',
      runId: row.run_id || undefined,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id || undefined,
      decision: row.decision,
      reason:
        typeof row.metadata?.reason === 'string'
          ? row.metadata.reason
          : undefined,
      createdAt: new Date(row.created_at).getTime(),
    }));
  }
}
