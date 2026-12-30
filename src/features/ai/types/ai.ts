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

export type ProviderOrigin = 'openai' | 'gemini' | 'claude' | 'test-deterministic';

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

export interface ChatAttachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
  textContent?: string;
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
  attachments?: ChatAttachment[];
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

export interface LeadContactItem {
  id: string;
  name: string;
  phone: string;
  email?: string;
  role?: string;
  preferredChannel: string;
}

export interface IsolatedLeadRecord {
  id: string;
  organizationId: string;
  name: string;
  contact: string;
  phone: string;
  email?: string;
  contacts?: LeadContactItem[];
  product: string;
  stage: string;
  source: string;
  estimatedValue?: number;
  generalNotes?: string;
  nextActionLabel?: string;
  nextActionTopic?: string;
  nextActionAt?: number | null;
  events: {
    id: string;
    t: number;
    type: string;
    res: string;
    note: string;
    appt?: number | null;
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

export interface LivePlatformAgendaEntry {
  leadId: string;
  leadName: string;
  title: string;
  timestamp: number;
  dateTimeFormatted: string;
  status: 'overdue' | 'today' | 'upcoming' | 'past';
  whatWasSpoken: string[];
  whatWillBeTreated: string;
}

export interface LivePlatformSnapshot {
  syncedAt: number;
  user: {
    id: string;
    name: string;
    identifier: string;
  };
  activeSection:
    | 'dashboard'
    | 'brain'
    | 'funil'
    | 'hoje'
    | 'agenda'
    | 'lista'
    | 'campanhas'
    | 'empresas'
    | 'comunicacao'
    | 'ai'
    | 'metas'
    | 'relatorios'
    | 'portal';
  database: {
    supabaseClientConfigured: boolean;
    supabaseServerConfigured?: boolean;
    storageMode: 'supabase-postgres' | 'local-browser-and-server';
    tables: string[];
  };
  crmSettings: {
    sellerName: string;
    currencySymbol: string;
    products: string[];
    sources: string[];
    theme: 'light' | 'dark';
    whatsappTemplate: string;
  };
  funilSummary: {
    totalLeads: number;
    activePipelineValue: number;
    wonValue: number;
    byStage: Record<string, { count: number; value: number }>;
  };
  hojeSummary: {
    overdueCount: number;
    dueTodayCount: number;
    firstTouchCount: number;
    stalledCount: number;
    upcomingCount: number;
    urgentLeadNames: string[];
  };
  agendaEntries: LivePlatformAgendaEntry[];
  leads: IsolatedLeadRecord[];
}

export type CrmAiMutation =
  | {
      type: 'create_lead';
      name: string;
      contact?: string;
      phone?: string;
      email?: string;
      product?: string;
      source?: string;
      stage?: string;
      estimatedValue?: number;
      generalNotes?: string;
    }
  | {
      type: 'log_event';
      leadId: string;
      leadName: string;
      channel: string;
      result: string;
      note: string;
      appointmentTs?: number | null;
    }
  | {
      type: 'add_contact';
      leadId: string;
      leadName: string;
      contactName: string;
      phone: string;
      email?: string;
      role?: string;
      preferredChannel?: string;
    };

export interface SyncContextPayload {
  organizationId: string;
  userId: string;
  platformSnapshot: LivePlatformSnapshot;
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
  attachments?: ChatAttachment[];
  platformSnapshot?: LivePlatformSnapshot;
}

export interface ChatResponsePayload {
  conversation: AiConversation;
  userMessage: AiMessage;
  assistantMessage: AiMessage;
  run: AiAgentRun;
  deduplicated: boolean;
  crmMutations?: CrmAiMutation[];
}
