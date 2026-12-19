import type {
  AgentExecutionStatus,
  AgentId,
  AgentMetrics,
  AiAgentRun,
  AiAuditLog,
  AiConversation,
  AiExecutionPolicy,
  AiMessage,
  ExecutionMode,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
  LivePlatformSnapshot,
  OrgRole,
} from '../../features/ai/types/ai.js';

/**
 * Contratos relacionais para persistência do OLHAR CRM + OLHAR AI.
 */

export type ContractProductScope = 'olhar-crm' | 'redeaula-crm';

export interface SupabaseAiAgentRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  slug: AgentId;
  name: string;
  description: string;
  kind: 'orchestrator' | 'specialist';
  system_prompt: string;
  model: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SupabaseAiAgentAssignmentRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  agent_id: string;
  agent_uuid?: string | null;
  user_id: string;
  can_use: boolean;
  allowed_mode: ExecutionMode;
  created_at: string;
}

export interface SupabaseAiConversationRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  user_id: string;
  agent_id: string | null;
  agent_uuid?: string | null;
  lead_id: string | null;
  title: string;
  mode: ExecutionMode;
  status: 'active' | 'archived';
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupabaseAiMessageRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  conversation_id: string;
  user_id: string | null;
  role: 'system' | 'user' | 'assistant';
  content: string;
  model: string | null;
  tokens_prompt: number | null;
  tokens_completion: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface SupabaseAiAgentRunRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  conversation_id: string | null;
  message_id: string | null;
  agent_id: string | null;
  agent_uuid?: string | null;
  user_id: string;
  idempotency_key: string;
  provider: string;
  model: string;
  status: AgentExecutionStatus;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number | null;
  error_message: string | null;
  created_at: string;
}

export interface SupabaseAiExecutionPolicyRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  name: string;
  allow_chat: boolean;
  allow_assisted: boolean;
  allow_autonomous: boolean;
  allow_external_actions: boolean;
  max_requests_per_user_hour: number;
  max_tokens_per_request: number;
  is_default: boolean;
  created_at: string;
}

export interface SupabaseAiAuditLogRow {
  id: string;
  organization_id: string;
  product_scope?: ContractProductScope;
  actor_user_id: string | null;
  actor_role: OrgRole | null;
  agent_id: string | null;
  agent_uuid?: string | null;
  run_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  decision: 'allowed' | 'denied' | 'error';
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AiPersistenceRepository {
  readonly mode: 'live-workspace' | 'isolated-test' | 'supabase';
  resolveOrgContext(
    organizationId: string,
    userId: string,
  ): Promise<IsolatedOrgContext | null>;
  syncPlatformSnapshot?(
    organizationId: string,
    userId: string,
    snapshot: LivePlatformSnapshot,
  ): void;
  getPlatformSnapshot?(organizationId: string): LivePlatformSnapshot | null;
  getLeadsForOrg(organizationId: string): Promise<IsolatedLeadRecord[]>;
  getLeadForOrg(
    organizationId: string,
    leadId: string,
  ): Promise<IsolatedLeadRecord | null>;
  getMarketingForOrg(organizationId: string): Promise<IsolatedMarketingMetric[]>;
  getFinanceForOrg(organizationId: string): Promise<IsolatedFinanceRecord[]>;
  isAgentAssignedToUser?(
    organizationId: string,
    userId: string,
    agentId: AgentId,
  ): Promise<boolean>;
  getPolicy(organizationId: string): Promise<AiExecutionPolicy>;
  getConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<AiConversation | null>;
  listConversations(
    organizationId: string,
    userId: string,
  ): Promise<AiConversation[]>;
  saveConversation(conversation: AiConversation): Promise<void>;
  listMessages(
    organizationId: string,
    conversationId: string,
  ): Promise<AiMessage[]>;
  saveMessage(message: AiMessage): Promise<void>;
  findRunByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<AiAgentRun | null>;
  countRunsLastHour(organizationId: string, userId: string): Promise<number>;
  saveRun(run: AiAgentRun): Promise<void>;
  recordAgentMetric(
    agentId: AgentId,
    status: AgentExecutionStatus,
    latencyMs: number,
  ): void;
  getAgentMetrics(agentId: AgentId): AgentMetrics;
  appendAuditLog(log: AiAuditLog): Promise<void>;
  listAuditLogs(organizationId: string): Promise<AiAuditLog[]>;
}
