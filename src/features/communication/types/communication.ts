import type { AgentId } from '../../ai/types/ai.js';

export type ProductScope = 'olhar-crm' | 'redeaula-crm';

export type CommChannelType = 'whatsapp' | 'voice';

export type CommConversationStatus =
  | 'open'
  | 'pending'
  | 'completed'
  | 'human_handoff';

export type CommAssigneeType = 'ai_agent' | 'human_staff' | 'unassigned';

export type CommOperationMode = 'manual' | 'autonomous';

export type CommLanguage = 'pt-AO' | 'pt-PT' | 'pt-BR' | 'en-US' | 'en-GB';

export interface AgentServiceHours {
  timezone: string;
  start: string; // HH:mm
  end: string; // HH:mm
  weekdays: number[]; // 0 (Dom) - 6 (Sáb)
}

export interface AgentCommunicationConfig {
  agentId: AgentId;
  organizationId: string;
  productScope: ProductScope;
  canReceiveMessages: boolean;
  canSendMessages: boolean;
  canReceiveCalls: boolean;
  canMakeCalls: boolean;
  canInitiateConversations: boolean;
  canWorkAutonomously: boolean;
  requiresHumanApproval: boolean;
  serviceHours: AgentServiceHours;
  dailyLimit: number;
  language: CommLanguage;
  personality: string;
  department: string;
  assignedPhoneNumber: string;
  updatedAt: number;
}

export interface CommunicationChannel {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  channelType: CommChannelType;
  provider: 'twilio' | 'openai_realtime';
  displayName: string;
  phoneNumberE164: string;
  webhookUrl?: string;
  isActive: boolean;
  hasServerCredentials: boolean;
  updatedAt: number;
}

export interface CommunicationConsent {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  leadId?: string | null;
  phoneE164: string;
  allowWhatsapp: boolean;
  allowCalls: boolean;
  allowAutonomousOutreach: boolean;
  optedOut: boolean;
  optOutReason?: string;
  consentSource: string;
  lastInboundWhatsappAt: number | null;
  whatsappWindowExpiresAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface CommunicationTemplate {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  name: string;
  category: 'utility' | 'authentication' | 'marketing';
  language: string;
  twilioContentSid?: string;
  bodyTemplate: string;
  variables: string[];
  approvalStatus: 'pending' | 'approved' | 'rejected';
  createdAt: number;
}

export interface CommunicationConversation {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  channelType: CommChannelType;
  leadId?: string | null;
  contactName: string;
  contactPhoneE164: string;
  status: CommConversationStatus;
  assignedType: CommAssigneeType;
  assignedAgentId?: AgentId | null;
  assignedUserId?: string | null;
  operationMode: CommOperationMode;
  unreadCount: number;
  lastMessagePreview: string;
  lastInboundAt: number | null;
  lastMessageAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface CommunicationMessage {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  conversationId: string;
  channelType: CommChannelType;
  direction: 'inbound' | 'outbound';
  senderType: 'client' | 'ai_agent' | 'human_staff' | 'system';
  senderId?: string;
  body: string;
  mediaType?: string;
  mediaUrl?: string;
  templateId?: string;
  externalMessageId?: string;
  deliveryStatus:
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'read'
    | 'received'
    | 'failed'
    | 'blocked';
  approvalStatus:
    | 'not_required'
    | 'pending_approval'
    | 'approved'
    | 'rejected';
  estimatedCostUsd: number;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface CommunicationCall {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  conversationId?: string | null;
  leadId?: string | null;
  agentId?: AgentId | null;
  direction: 'inbound' | 'outbound';
  fromNumberE164: string;
  toNumberE164: string;
  externalCallSid?: string;
  status:
    | 'queued'
    | 'ringing'
    | 'in_progress'
    | 'completed'
    | 'transferred'
    | 'no_answer'
    | 'busy'
    | 'failed'
    | 'blocked';
  language: CommLanguage;
  voiceProvider: 'openai_realtime' | 'twilio_twiml';
  durationSeconds: number;
  transcript: string;
  summary?: string;
  outcome?: string;
  transferredToUserId?: string | null;
  estimatedCostUsd: number;
  startedAt: number;
  endedAt?: number | null;
}

export interface CommunicationHandoff {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  conversationId: string;
  callId?: string | null;
  fromAgentId: AgentId;
  toUserId?: string | null;
  triggerReason: string;
  summary: string;
  contextSnapshot: Record<string, unknown>;
  status: 'pending' | 'accepted' | 'resolved';
  createdAt: number;
  resolvedAt?: number | null;
}

export interface CommunicationUsageRecord {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  usageDate: string; // YYYY-MM-DD
  agentId?: AgentId | null;
  channelType: 'whatsapp' | 'voice' | 'ai_realtime' | 'ai_text';
  unitsCount: number;
  durationSeconds: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
  referenceId?: string;
  createdAt: number;
}

export interface CommunicationBudgetPolicy {
  organizationId: string;
  productScope: ProductScope;
  dailyCostLimitUsd: number;
  dailyMessageLimit: number;
  dailyCallLimit: number;
  humanTransferPhoneE164?: string;
}

export interface CommunicationAuditLog {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  actorType: 'user' | 'ai_agent' | 'webhook' | 'system';
  actorId: string;
  agentId?: AgentId | null;
  action: string;
  channelType: 'whatsapp' | 'voice' | 'crm';
  decision: 'allowed' | 'denied' | 'approval_required' | 'error';
  reason?: string;
  resourceType: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface AutonomousMissionStep {
  leadId: string;
  leadName: string;
  phoneE164: string;
  action: 'whatsapp' | 'voice_call' | 'skipped';
  status: 'sent' | 'approval_required' | 'blocked' | 'skipped' | 'failed';
  detail: string;
  timestamp: number;
}

export interface AutonomousMissionRun {
  id: string;
  organizationId: string;
  productScope: ProductScope;
  agentId: AgentId;
  requestedByUserId: string;
  objective: string;
  channel: CommChannelType;
  status: 'running' | 'paused' | 'stopped' | 'completed' | 'failed';
  totalTargets: number;
  processedTargets: number;
  sentCount: number;
  approvalRequiredCount: number;
  blockedCount: number;
  steps: AutonomousMissionStep[];
  reportSummary: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number | null;
}

export interface CommunicationDashboardMetrics {
  messagesReceived: number;
  messagesSent: number;
  callsReceived: number;
  callsMade: number;
  callsAnswered: number;
  callsTransferred: number;
  resolvedByAi: number;
  handedOffToHuman: number;
  totalEstimatedCostUsd: number;
  totalCallSeconds: number;
}

export interface CommunicationIntegrationStatus {
  twilioWhatsappConfigured: boolean;
  twilioVoiceConfigured: boolean;
  openaiRealtimeConfigured: boolean;
  openaiApiConfigured: boolean;
  geminiFallbackConfigured: boolean;
  supabasePersistenceConfigured: boolean;
  configuredWhatsappNumber?: string;
  configuredVoiceNumber?: string;
  webhookBaseUrl?: string;
}

export interface CommunicationStateSnapshot {
  organizationId: string;
  productScope: ProductScope;
  integrationStatus: CommunicationIntegrationStatus;
  metrics: CommunicationDashboardMetrics;
  budgetPolicy: CommunicationBudgetPolicy;
  agentConfigs: AgentCommunicationConfig[];
  channels: CommunicationChannel[];
  conversations: CommunicationConversation[];
  messagesByConversation: Record<string, CommunicationMessage[]>;
  calls: CommunicationCall[];
  consents: CommunicationConsent[];
  templates: CommunicationTemplate[];
  handoffs: CommunicationHandoff[];
  usageRecords: CommunicationUsageRecord[];
  auditLogs: CommunicationAuditLog[];
  missions: AutonomousMissionRun[];
}
