export type AgentId =
  | 'olhar-orchestrator'
  | 'olhar-sales'
  | 'olhar-marketing'
  | 'olhar-support'
  | 'olhar-finance'
  | 'olhar-intelligence'
  | 'olhar-management'
  | 'olhar-prospecting'
  | 'olhar-automation';

export type ExecutionMode = 'manual' | 'assisted' | 'autonomous';

export type AgentExecutionStatus =
  | 'completed'
  | 'awaiting_approval'
  | 'refused'
  | 'error'
  | 'aborted';

export type OrgRole = 'owner' | 'admin' | 'manager' | 'agent' | 'viewer';

export type ProviderOrigin = 'openai' | 'test-deterministic';

export type InputChannel = 'text' | 'voice';

export type AiLanguage = 'pt-PT' | 'pt-BR' | 'en-US' | 'en-GB';

export interface AgentMetrics {
  totalRuns: number;
  successRuns: number;
  errorRuns: number;
  refusedRuns: number;
  avgLatencyMs: number;
  lastRunAt: number | null;
}

export interface AgentDefinition {
  id: AgentId;
  name: string;
  shortName: string;
  specialty: string;
  description: string;
  instructions: string;
  responsibilities: string[];
  operationalLimits: string[];
  defaultModel: string;
  active: boolean;
  authorizedCapabilities: string[];
  allowedModes: ExecutionMode[];
}

export interface AgentWithRuntime extends AgentDefinition {
  metrics: AgentMetrics;
}

export interface AgentInternalResponse {
  agentId: AgentId;
  agentName: string;
  receivedRequest: string;
  result: string;
  dataUsed: string[];
  limitations: string[];
  status: AgentExecutionStatus;
  processingTimeMs: number;
  providerOrigin: ProviderOrigin;
  model: string;
  requiresApproval?: boolean;
  proposedAction?: string;
}

export interface AiMessage {
  id: string;
  organizationId: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  agentId: AgentId;
  mode: ExecutionMode;
  participatingAgents: AgentId[];
  specialistOutputs?: AgentInternalResponse[];
  providerOrigin?: ProviderOrigin;
  model?: string;
  status: AgentExecutionStatus;
  inputChannel?: InputChannel;
  processingTimeMs?: number;
  errorMessage?: string;
  createdAt: number;
}

export interface AiConversation {
  id: string;
  organizationId: string;
  userId: string;
  title: string;
  activeAgentId: AgentId;
  mode: ExecutionMode;
  leadId?: string | null;
  status: 'active' | 'archived';
  createdAt: number;
  updatedAt: number;
}

export interface AiAgentRun {
  id: string;
  organizationId: string;
  conversationId: string;
  messageId: string;
  agentId: AgentId;
  userId: string;
  idempotencyKey: string;
  providerOrigin: ProviderOrigin;
  model: string;
  status: AgentExecutionStatus;
  tokensIn: number;
  tokensOut: number;
  latencyMs: number;
  errorMessage?: string;
  createdAt: number;
}

export interface AiAuditLog {
  id: string;
  organizationId: string;
  actorUserId: string;
  actorRole: OrgRole;
  agentId: AgentId;
  runId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  decision: 'allowed' | 'denied' | 'error';
  reason?: string;
  createdAt: number;
}

export interface AiExecutionPolicy {
  id: string;
  organizationId: string;
  allowChat: boolean;
  allowAssistedMode: boolean;
  allowAutonomousMode: false;
  allowExternalActions: false;
  maxTokensPerRequest: number;
  maxRequestsPerHour: number;
}

export interface IsolatedOrgContext {
  organizationId: string;
  organizationName: string;
  userId: string;
  userName: string;
  role: OrgRole;
}

export interface IsolatedLeadRecord {
  id: string;
  organizationId: string;
  name: string;
  contact: string;
  phone: string;
  email?: string;
  product: string;
  stage: string;
  source: string;
  estimatedValue?: number;
  generalNotes?: string;
  nextActionLabel?: string;
  nextActionAt?: number | null;
  events: {
    id: string;
    t: number;
    type: string;
    res: string;
    note: string;
  }[];
  createdAt: number;
  updatedAt: number;
}

export interface IsolatedMarketingMetric {
  id: string;
  organizationId: string;
  channel: string;
  campaignName: string;
  leadsGenerated: number;
  spend: number;
  conversions: number;
  periodLabel: string;
}

export interface IsolatedFinanceRecord {
  id: string;
  organizationId: string;
  type: 'revenue' | 'expense' | 'forecast';
  label: string;
  amount: number;
  currency: string;
  periodLabel: string;
}

export interface ChatRequestPayload {
  organizationId: string;
  userId: string;
  conversationId?: string;
  agentId: AgentId;
  mode: ExecutionMode;
  message: string;
  leadId?: string | null;
  idempotencyKey: string;
  inputChannel?: InputChannel;
  language?: AiLanguage;
}

export interface ChatResponsePayload {
  conversation: AiConversation;
  userMessage: AiMessage;
  assistantMessage: AiMessage;
  run: AiAgentRun;
  deduplicated: boolean;
}
