import { z } from 'zod';
import { AgentId } from '../../features/ai/types/ai.js';

/**
 * Contratos preparados para orquestração assíncrona futura com Inngest.
 * Nesta fase, não existem workers fictícios nem execuções externas ativas.
 */

export type OlharInngestEventName =
  | 'olhar/ai.conversation.summarize'
  | 'olhar/ai.analytics.deep_report'
  | 'olhar/ai.agents.coordinated_run'
  | 'olhar/ai.workflow.scheduled_check';

export type InngestJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface OlharInngestEvents {
  'olhar/ai.conversation.summarize': {
    data: {
      organizationId: string;
      conversationId: string;
      requestedByUserId: string;
      idempotencyKey: string;
    };
  };
  'olhar/ai.analytics.deep_report': {
    data: {
      organizationId: string;
      requestedByUserId: string;
      agentIds: AgentId[];
      periodLabel: string;
      idempotencyKey: string;
    };
  };
  'olhar/ai.agents.coordinated_run': {
    data: {
      organizationId: string;
      conversationId: string;
      requestedByUserId: string;
      targetAgents: AgentId[];
      prompt: string;
      idempotencyKey: string;
    };
  };
  'olhar/ai.workflow.scheduled_check': {
    data: {
      organizationId: string;
      workflowId: string;
      requestedByUserId: string;
      dryRun: true;
      idempotencyKey: string;
    };
  };
}

export interface InngestJobDescriptor {
  id: string;
  eventName: OlharInngestEventName;
  organizationId: string;
  requestedByUserId: string;
  idempotencyKey: string;
  maxRetries: number;
  timeoutSeconds: number;
  status: InngestJobStatus;
  dryRunOnly: boolean;
  createdAt: number;
  updatedAt: number;
}

const agentIdSchema = z.enum([
  'olhar-orchestrator',
  'olhar-sales',
  'olhar-marketing',
  'olhar-support',
  'olhar-finance',
  'olhar-intelligence',
  'olhar-management',
  'olhar-prospecting',
  'olhar-automation',
]);

export const INNGEST_EVENT_SCHEMAS = {
  'olhar/ai.conversation.summarize': z.object({
    organizationId: z.string().min(1),
    conversationId: z.string().min(1),
    requestedByUserId: z.string().min(1),
    idempotencyKey: z.string().min(8),
  }),
  'olhar/ai.analytics.deep_report': z.object({
    organizationId: z.string().min(1),
    requestedByUserId: z.string().min(1),
    agentIds: z.array(agentIdSchema).min(1).max(8),
    periodLabel: z.string().min(2).max(60),
    idempotencyKey: z.string().min(8),
  }),
  'olhar/ai.agents.coordinated_run': z.object({
    organizationId: z.string().min(1),
    conversationId: z.string().min(1),
    requestedByUserId: z.string().min(1),
    targetAgents: z.array(agentIdSchema).min(1).max(5),
    prompt: z.string().trim().min(1).max(4000),
    idempotencyKey: z.string().min(8),
  }),
  'olhar/ai.workflow.scheduled_check': z.object({
    organizationId: z.string().min(1),
    workflowId: z.string().min(1),
    requestedByUserId: z.string().min(1),
    dryRun: z.literal(true),
    idempotencyKey: z.string().min(8),
  }),
} as const;

const VALID_TRANSITIONS: Record<InngestJobStatus, InngestJobStatus[]> = {
  queued: ['running', 'cancelled'],
  running: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: ['queued'],
  cancelled: [],
};

export function isValidInngestTransition(
  from: InngestJobStatus,
  to: InngestJobStatus,
): boolean {
  return VALID_TRANSITIONS[from].includes(to);
}

export function buildInngestIdempotencyKey(
  organizationId: string,
  eventName: OlharInngestEventName,
  uniqueSeed: string,
): string {
  return `${organizationId}:${eventName}:${uniqueSeed}`;
}

export function prepareInngestJobContract<K extends OlharInngestEventName>(
  eventName: K,
  rawData: OlharInngestEvents[K]['data'],
): InngestJobDescriptor {
  const schema = INNGEST_EVENT_SCHEMAS[eventName];
  const parsed = schema.parse(rawData);
  const spec = INNGEST_FUNCTION_SPECS.find((s) => s.eventName === eventName);
  const now = Date.now();
  return {
    id: `ing-${now}-${Math.random().toString(36).slice(2, 7)}`,
    eventName,
    organizationId: parsed.organizationId,
    requestedByUserId: parsed.requestedByUserId,
    idempotencyKey: parsed.idempotencyKey,
    maxRetries: spec?.retries ?? 2,
    timeoutSeconds: spec?.timeoutSeconds ?? 60,
    status: 'queued',
    dryRunOnly: true,
    createdAt: now,
    updatedAt: now,
  };
}

export const INNGEST_FUNCTION_SPECS: ReadonlyArray<{
  id: string;
  eventName: OlharInngestEventName;
  retries: number;
  timeoutSeconds: number;
  description: string;
}> = [
  {
    id: 'olhar-ai-conversation-summarize',
    eventName: 'olhar/ai.conversation.summarize',
    retries: 3,
    timeoutSeconds: 45,
    description: 'Gera resumo estruturado de conversas longas por organização.',
  },
  {
    id: 'olhar-ai-deep-report',
    eventName: 'olhar/ai.analytics.deep_report',
    retries: 3,
    timeoutSeconds: 120,
    description: 'Processa relatórios multi-agente de faturamento, marketing e pipeline.',
  },
  {
    id: 'olhar-ai-coordinated-run',
    eventName: 'olhar/ai.agents.coordinated_run',
    retries: 2,
    timeoutSeconds: 90,
    description: 'Coordena execuções assíncronas com steps independentes e auditados.',
  },
  {
    id: 'olhar-ai-scheduled-check',
    eventName: 'olhar/ai.workflow.scheduled_check',
    retries: 2,
    timeoutSeconds: 30,
    description: 'Avalia condições de workflow em modo dry-run antes de aprovações futuras.',
  },
];
