import type { AgentId, AiAuditLog, OrgRole } from '../../features/ai/types/ai.js';

export function createAuditEntry(params: {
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
}): AiAuditLog {
  return {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    organizationId: params.organizationId,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    agentId: params.agentId,
    runId: params.runId,
    action: params.action,
    resourceType: params.resourceType,
    resourceId: params.resourceId,
    decision: params.decision,
    reason: params.reason,
    createdAt: Date.now(),
  };
}
