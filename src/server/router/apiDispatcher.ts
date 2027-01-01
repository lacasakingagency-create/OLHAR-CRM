import {
  handleGetAgents,
  handleGetAuditLogs,
  handleGetContext,
  handleGetConversations,
  handleGetHealth,
  handlePostChat,
  handlePostSpeak,
  handlePostSyncContext,
  handlePostTranscribe,
  type ApiResponseShape,
} from '../ai/httpRouter.js';
import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../ai/vercelAdapter.js';
import {
  handleGetCommunicationState,
  handlePostCommunicationAutonomous,
  handlePostCommunicationConfig,
  handlePostCommunicationHandoff,
  handlePostCommunicationSend,
  handlePostCommunicationUnifiedAction,
  handleTwilioVoiceStatusWebhookHttp,
  handleTwilioVoiceTurnWebhookHttp,
  handleTwilioVoiceWebhookHttp,
  handleTwilioWhatsappWebhookHttp,
} from '../communication/communicationRouter.js';
import {
  handleGetGoalsState,
  handleGetPortalOverview,
  handlePostGoalsAction,
  handlePostPortalAction,
} from '../goals/goalsRouter.js';
import { handlePostBoardAction } from '../boards/boardsRouter.js';
import {
  handleGetPortalSubscriptions,
  handleGetSubscriptionPlans,
  handleGetSubscriptionState,
  handlePostPaymentWebhook,
  handlePostPortalSubscriptionsAction,
  handlePostSubscriptionAction,
} from '../subscriptions/subscriptionsRouter.js';
import { enforceWorkspaceSubscriptionGate } from '../subscriptions/accessGate.js';
import {
  handleGetCheckoutOptions,
  handleGetPaymentCenterOverview,
  handlePostCreateCheckoutSession,
  handlePostPaymentCenterAction,
  handlePostUnifiedPaymentWebhook,
} from '../payments/paymentCenterRouter.js';
import {
  handleAcceptInvitation,
  handleAcceptPendingInvitationById,
  handleCancelInvitation,
  handleCreateInvitation,
  handleCreatePermissionTemplate,
  handleDeleteCustomRole,
  handleDeletePermissionTemplate,
  handleGetMyPermissions,
  handleGetTeamState,
  handleListMyPendingInvitations,
  handleLogTeamAuditEvent,
  handleRemoveMember,
  handleResendInvitation,
  handleUpdateMember,
  handleUpdateMemberStatus,
  handleUpsertCustomRole,
  handleValidateInvitationToken,
} from '../team/teamRouter.js';
import {
  requireAnyOrgPermission,
  requireOrgPermission,
  resolveBoardActionPermission,
  resolveCommActionPermission,
  resolveGoalsActionPermission,
} from '../team/teamAuth.js';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';
type RouteQuery = Record<string, string | string[]>;

interface ResolvedRouteRequest {
  pathname: string;
  query: RouteQuery;
  cleanPathAndSearch: string;
}

const INTERNAL_PATH_PARAM = '__path';
const ENTRYPOINT_PATH = '/api/index';

function pickParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

function getHeaderValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const raw = headers[name.toLowerCase()] ?? headers[name];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && raw.length > 0) return raw[0];
  return undefined;
}

function normalizePathname(rawPathname: string): string {
  const collapsed = rawPathname.replace(/\/{2,}/g, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

function isEntrypointPath(pathname: string): boolean {
  return pathname === ENTRYPOINT_PATH || pathname === `${ENTRYPOINT_PATH}.ts`;
}

function resolveRequestRoute(req: VercelRequestLike): ResolvedRouteRequest {
  const rawUrl = typeof req.url === 'string' && req.url.trim().length > 0 ? req.url.trim() : '/';
  const parsedUrl = new URL(rawUrl, 'http://localhost');

  const query: RouteQuery = {};
  for (const [key, value] of parsedUrl.searchParams.entries()) {
    if (key === INTERNAL_PATH_PARAM) continue;
    const existing = query[key];
    if (existing === undefined) {
      query[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      query[key] = [existing, value];
    }
  }

  if (req.query && typeof req.query === 'object') {
    for (const [key, value] of Object.entries(req.query)) {
      if (key === INTERNAL_PATH_PARAM || value === undefined) continue;
      if (query[key] === undefined) {
        query[key] = value;
      }
    }
  }

  let rawPathname = normalizePathname(parsedUrl.pathname);

  const originalUrlHeader = getHeaderValue(req.headers, 'x-vercel-original-url');
  if (isEntrypointPath(rawPathname) && originalUrlHeader) {
    const parsedOriginal = new URL(originalUrlHeader, 'http://localhost');
    const candidate = normalizePathname(parsedOriginal.pathname);
    if (candidate.startsWith('/api/') && !isEntrypointPath(candidate)) {
      rawPathname = candidate;
      for (const [key, value] of parsedOriginal.searchParams.entries()) {
        if (key !== INTERNAL_PATH_PARAM && query[key] === undefined) {
          query[key] = value;
        }
      }
    }
  }

  if (isEntrypointPath(rawPathname) || rawPathname === '/') {
    const rewrittenPath =
      pickParam(req.query?.[INTERNAL_PATH_PARAM]) ??
      parsedUrl.searchParams.get(INTERNAL_PATH_PARAM) ??
      undefined;
    if (rewrittenPath) {
      const sanitized = rewrittenPath
        .split('?')[0]
        .replace(/^\/+/, '')
        .replace(/\/{2,}/g, '/');
      if (sanitized && !sanitized.includes('..')) {
        rawPathname = sanitized.startsWith('api/')
          ? normalizePathname(`/${sanitized}`)
          : normalizePathname(`/api/${sanitized}`);
      }
    }
  }

  const cleanParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      for (const item of value) cleanParams.append(key, item);
    } else {
      cleanParams.append(key, value);
    }
  }
  const cleanSearch = cleanParams.toString();
  const cleanPathAndSearch = cleanSearch ? `${rawPathname}?${cleanSearch}` : rawPathname;

  return { pathname: rawPathname, query, cleanPathAndSearch };
}

function resolveWebhookBaseUrl(headers: Record<string, string | string[] | undefined>): string {
  const envBase = process.env.TWILIO_WEBHOOK_BASE_URL?.trim();
  if (envBase) return envBase.replace(/\/+$/, '');
  const protoRaw = getHeaderValue(headers, 'x-forwarded-proto');
  const proto = protoRaw ? protoRaw.split(',')[0].trim() : 'https';
  const host =
    getHeaderValue(headers, 'x-forwarded-host') ||
    getHeaderValue(headers, 'host') ||
    'localhost';
  return `${proto}://${host}`;
}

type RouteHandlerContext = {
  req: VercelRequestLike;
  query: RouteQuery;
  cleanPathAndSearch: string;
  headers: Record<string, string | string[] | undefined>;
  signal: AbortSignal;
};

interface RouteDefinition {
  allowedMethods: HttpMethod | HttpMethod[];
  handle: (ctx: RouteHandlerContext) => Promise<ApiResponseShape> | ApiResponseShape;
}

const API_ROUTES: Record<string, RouteDefinition> = {
  // --- Health & AI ---
  '/api/health': {
    allowedMethods: 'GET',
    handle: () => handleGetHealth(),
  },
  '/api/ai/agents': {
    allowedMethods: 'GET',
    handle: () => handleGetAgents(),
  },
  '/api/ai/context': {
    allowedMethods: 'GET',
    handle: async ({ query, headers }) => {
      const orgId = pickParam(query.organizationId);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: orgId,
        module: 'brain',
        action: 'view',
      });
      if (!perm.ok) return perm.response;
      return handleGetContext(orgId, pickParam(query.userId), { headers });
    },
  },
  '/api/ai/conversations': {
    allowedMethods: 'GET',
    handle: async ({ query, headers }) => {
      const orgId = pickParam(query.organizationId);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: orgId,
        module: 'brain',
        action: 'view',
      });
      if (!perm.ok) return perm.response;
      return handleGetConversations(
        {
          organizationId: orgId,
          userId: pickParam(query.userId),
          conversationId: pickParam(query.conversationId),
        },
        { headers },
      );
    },
  },
  '/api/ai/audit': {
    allowedMethods: 'GET',
    handle: async ({ query, headers }) => {
      const orgId = pickParam(query.organizationId);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: orgId,
        module: 'audit',
        action: 'view',
      });
      if (!perm.ok) return perm.response;
      return handleGetAuditLogs(
        {
          organizationId: orgId,
          userId: pickParam(query.userId),
        },
        { headers },
      );
    },
  },
  '/api/ai/chat': {
    allowedMethods: 'POST',
    handle: async ({ req, headers, signal }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'brain',
        action: 'create',
      });
      if (!perm.ok) return perm.response;
      return handlePostChat(req.body, { headers, signal });
    },
  },
  '/api/ai/transcribe': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'brain',
        action: 'create',
      });
      if (!perm.ok) return perm.response;
      return handlePostTranscribe(req.body, { headers });
    },
  },
  '/api/ai/sync': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'brain',
        action: 'edit',
      });
      if (!perm.ok) return perm.response;
      return handlePostSyncContext(req.body, { headers });
    },
  },
  '/api/ai/speak': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'brain',
        action: 'view',
      });
      if (!perm.ok) return perm.response;
      return handlePostSpeak(req.body, { headers });
    },
  },

  // --- Central de Comunicação ---
  '/api/communication/state': {
    allowedMethods: 'GET',
    handle: async ({ query, headers }) => {
      const orgId = pickParam(query.organizationId);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: orgId,
        module: 'communication',
        action: 'view',
      });
      if (!perm.ok) return perm.response;
      return handleGetCommunicationState(
        {
          organizationId: orgId,
          userId: pickParam(query.userId),
          agentId: pickParam(query.agentId),
          channelType: pickParam(query.channelType),
          period: pickParam(query.period),
        },
        { headers },
      );
    },
  },
  '/api/communication/action': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const reqPerm = resolveCommActionPermission(req.body);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: reqPerm.module,
        action: reqPerm.action,
      });
      if (!perm.ok) return perm.response;
      return handlePostCommunicationUnifiedAction(req.body, { headers });
    },
  },
  '/api/communication/agents-config': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'communication',
        action: 'manage',
      });
      if (!perm.ok) return perm.response;
      return handlePostCommunicationConfig(req.body, { headers });
    },
  },
  '/api/communication/send': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const requestedOrgId =
        typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: requestedOrgId,
        module: 'communication',
        action: 'create',
      });
      if (!perm.ok) return perm.response;
      return handlePostCommunicationSend(req.body, { headers });
    },
  },
  '/api/communication/autonomous': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'communication',
        action: 'manage',
      });
      if (!perm.ok) return perm.response;
      return handlePostCommunicationAutonomous(req.body, { headers });
    },
  },
  '/api/communication/handoff': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId:
          typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined,
        module: 'communication',
        action: 'assign',
      });
      if (!perm.ok) return perm.response;
      return handlePostCommunicationHandoff(req.body, { headers });
    },
  },

  // --- Webhooks Twilio (rota unificada ?hook=... e rotas dedicadas) ---
  '/api/communication/webhooks': {
    allowedMethods: ['GET', 'POST'],
    handle: ({ req, query, cleanPathAndSearch, headers }) => {
      const base = resolveWebhookBaseUrl(headers);
      const fullUrl = `${base}${cleanPathAndSearch}`;
      const hook = pickParam(query.hook) || 'whatsapp';

      if (hook === 'voice') {
        return handleTwilioVoiceWebhookHttp(
          req.method === 'GET' ? query : req.body,
          fullUrl,
          base,
          headers,
          query,
        );
      }
      if (hook === 'voice-turn') {
        return handleTwilioVoiceTurnWebhookHttp(
          req.body,
          base,
          query,
          undefined,
          headers,
          fullUrl,
        );
      }
      if (hook === 'voice-status') {
        return handleTwilioVoiceStatusWebhookHttp(
          req.body,
          query,
          undefined,
          headers,
          fullUrl,
        );
      }
      return handleTwilioWhatsappWebhookHttp(req.body, fullUrl, headers, query);
    },
  },
  '/api/communication/webhooks/twilio-whatsapp': {
    allowedMethods: 'POST',
    handle: ({ req, query, cleanPathAndSearch, headers }) => {
      const base = resolveWebhookBaseUrl(headers);
      const fullUrl = `${base}${cleanPathAndSearch}`;
      return handleTwilioWhatsappWebhookHttp(req.body, fullUrl, headers, query);
    },
  },
  '/api/communication/webhooks/twilio-voice': {
    allowedMethods: ['GET', 'POST'],
    handle: ({ req, query, cleanPathAndSearch, headers }) => {
      const base = resolveWebhookBaseUrl(headers);
      const fullUrl = `${base}${cleanPathAndSearch}`;
      return handleTwilioVoiceWebhookHttp(
        req.method === 'GET' ? query : req.body,
        fullUrl,
        base,
        headers,
        query,
      );
    },
  },
  '/api/communication/webhooks/twilio-voice-turn': {
    allowedMethods: 'POST',
    handle: ({ req, query, cleanPathAndSearch, headers }) => {
      const base = resolveWebhookBaseUrl(headers);
      const fullUrl = `${base}${cleanPathAndSearch}`;
      return handleTwilioVoiceTurnWebhookHttp(
        req.body,
        base,
        query,
        undefined,
        headers,
        fullUrl,
      );
    },
  },
  '/api/communication/webhooks/twilio-voice-status': {
    allowedMethods: 'POST',
    handle: ({ req, query, cleanPathAndSearch, headers }) => {
      const base = resolveWebhookBaseUrl(headers);
      const fullUrl = `${base}${cleanPathAndSearch}`;
      return handleTwilioVoiceStatusWebhookHttp(
        req.body,
        query,
        undefined,
        headers,
        fullUrl,
      );
    },
  },

  // --- Metas e Faturamento ---
  '/api/goals/state': {
    allowedMethods: 'GET',
    handle: async ({ query, headers }) => {
      const orgId = pickParam(query.organizationId);
      const perm = await requireAnyOrgPermission({
        headers,
        requestedOrganizationId: orgId,
        requirements: [
          { module: 'goals', action: 'view' },
          { module: 'reports', action: 'view' },
        ],
      });
      if (!perm.ok) return perm.response;
      return handleGetGoalsState(
        {
          organizationId: orgId,
          userId: pickParam(query.userId),
          periodStart: pickParam(query.periodStart),
          periodEnd: pickParam(query.periodEnd),
          companyId: pickParam(query.companyId),
          branchId: pickParam(query.branchId),
          departmentId: pickParam(query.departmentId),
          teamId: pickParam(query.teamId),
          sellerUserId: pickParam(query.sellerUserId),
        },
        { headers },
      );
    },
  },
  '/api/goals/action': {
    allowedMethods: 'POST',
    handle: async ({ req, headers }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const requestedOrgId =
        typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined;
      const reqPerm = resolveGoalsActionPermission(req.body);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: requestedOrgId,
        module: reqPerm.module,
        action: reqPerm.action,
      });
      if (!perm.ok) return perm.response;
      return handlePostGoalsAction(req.body, { headers });
    },
  },

  // --- Portal Administrativo ---
  '/api/portal/overview': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetPortalOverview(
        {
          organizationId: pickParam(query.organizationId),
          userId: pickParam(query.userId),
        },
        { headers },
      ),
  },
  '/api/portal/action': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handlePostPortalAction(req.body, { headers }),
  },

  // --- ABIZMAR BOARD ---
  '/api/boards/action': {
    allowedMethods: 'POST',
    handle: async ({ req, headers, signal }) => {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const requestedOrgId =
        typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined;
      const reqPerm = resolveBoardActionPermission(req.body);
      const perm = await requireOrgPermission({
        headers,
        requestedOrganizationId: requestedOrgId,
        module: reqPerm.module,
        action: reqPerm.action,
      });
      if (!perm.ok) return perm.response;
      return handlePostBoardAction(req.body, { headers, signal });
    },
  },

  // --- Subscrições, Planos e Pagamentos ---
  '/api/subscriptions/plans': {
    allowedMethods: 'GET',
    handle: () => handleGetSubscriptionPlans(),
  },
  '/api/subscriptions/state': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetSubscriptionState(
        {
          organizationId: pickParam(query.organizationId),
          userId: pickParam(query.userId),
        },
        { headers },
      ),
  },
  '/api/subscriptions/action': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handlePostSubscriptionAction(req.body, { headers }),
  },
  '/api/subscriptions/webhook': {
    allowedMethods: 'POST',
    handle: ({ req, query, headers }) => {
      const p = pickParam(query.provider);
      const provider: 'stripe' | 'emis_mcx' | 'pix' =
        p === 'emis_mcx' || p === 'pix' ? p : 'stripe';
      const sig =
        getHeaderValue(headers, 'stripe-signature') ||
        getHeaderValue(headers, 'x-webhook-signature') ||
        undefined;
      const rawBody =
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      return handlePostPaymentWebhook({
        provider,
        rawBody,
        signatureHeader: sig,
        body: req.body,
      });
    },
  },
  '/api/portal/subscriptions': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetPortalSubscriptions(
        {
          organizationId: pickParam(query.organizationId),
          userId: pickParam(query.userId),
        },
        { headers },
      ),
  },
  '/api/portal/subscriptions/action': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handlePostPortalSubscriptionsAction(req.body, { headers }),
  },
  // --- ABIZMAR Payment Center & Global Checkout ---
  '/api/payments/checkout-options': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetCheckoutOptions(
        {
          organizationId: pickParam(query.organizationId),
          countryCode: pickParam(query.countryCode),
        },
        { headers },
      ),
  },
  '/api/payments/checkout/session': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handlePostCreateCheckoutSession(req.body, { headers }),
  },
  '/api/payments/webhook': {
    allowedMethods: 'POST',
    handle: ({ req, query, headers }) => {
      const p = pickParam(query.provider);
      const provider: 'stripe' | 'paypal' | 'airtm' | 'emis_mcx' | 'pix' =
        p === 'paypal' || p === 'airtm' || p === 'emis_mcx' || p === 'pix'
          ? p
          : 'stripe';
      const sig =
        getHeaderValue(headers, 'stripe-signature') ||
        getHeaderValue(headers, 'x-webhook-signature') ||
        undefined;
      const rawBody =
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      return handlePostUnifiedPaymentWebhook({
        provider,
        rawBody,
        signatureHeader: sig,
        body: req.body,
      });
    },
  },
  '/api/portal/payment-center': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetPaymentCenterOverview(
        {
          range: pickParam(query.range),
          startDate: pickParam(query.startDate),
          endDate: pickParam(query.endDate),
          country: pickParam(query.country),
          currency: pickParam(query.currency),
          gateway: pickParam(query.gateway),
          plan: pickParam(query.plan),
          organizationId: pickParam(query.organizationId),
        },
        { headers },
      ),
  },
  '/api/portal/payment-center/action': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handlePostPaymentCenterAction(req.body, { headers }),
  },

  // --- Equipa, Convites, Funções e Permissões (RBAC) ---
  '/api/team/me-permissions': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetMyPermissions(
        { organizationId: pickParam(query.organizationId) },
        { headers },
      ),
  },
  '/api/team/state': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleGetTeamState(
        { organizationId: pickParam(query.organizationId) },
        { headers },
      ),
  },
  '/api/team/audit': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleLogTeamAuditEvent(req.body, { headers }),
  },
  '/api/team/invitations': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleCreateInvitation(req.body, {
        headers,
        baseUrl: resolveWebhookBaseUrl(headers),
      }),
  },
  '/api/invitations/validate': {
    allowedMethods: 'GET',
    handle: ({ query, headers }) =>
      handleValidateInvitationToken(pickParam(query.token) || '', { headers }),
  },
  '/api/invitations/accept': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleAcceptInvitation(req.body, { headers }),
  },
  '/api/invitations/mine': {
    allowedMethods: 'GET',
    handle: ({ headers }) =>
      handleListMyPendingInvitations({ headers }),
  },
  '/api/invitations/accept-by-id': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleAcceptPendingInvitationById(req.body, { headers }),
  },
  '/api/team/roles': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleUpsertCustomRole(null, req.body, { headers }),
  },
  '/api/team/templates': {
    allowedMethods: 'POST',
    handle: ({ req, headers }) =>
      handleCreatePermissionTemplate(req.body, { headers }),
  },
};

function resolveDynamicTeamRoute(pathname: string): RouteDefinition | null {
  let match = pathname.match(/^\/api\/team\/invitations\/([^/]+)\/resend$/);
  if (match) {
    const invitationId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'POST',
      handle: ({ req, headers }) =>
        handleResendInvitation(invitationId, req.body, {
          headers,
          baseUrl: resolveWebhookBaseUrl(headers),
        }),
    };
  }

  match = pathname.match(/^\/api\/team\/invitations\/([^/]+)\/cancel$/);
  if (match) {
    const invitationId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'POST',
      handle: ({ req, headers }) =>
        handleCancelInvitation(invitationId, req.body, { headers }),
    };
  }

  match = pathname.match(/^\/api\/team\/members\/([^/]+)\/update$/);
  if (match) {
    const userId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'POST',
      handle: ({ req, headers }) =>
        handleUpdateMember(userId, req.body, { headers }),
    };
  }

  match = pathname.match(/^\/api\/team\/members\/([^/]+)\/status$/);
  if (match) {
    const userId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'POST',
      handle: ({ req, headers }) =>
        handleUpdateMemberStatus(userId, req.body, { headers }),
    };
  }

  match = pathname.match(/^\/api\/team\/members\/([^/]+)$/);
  if (match) {
    const userId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'DELETE',
      handle: ({ req, query, headers }) => {
        const bodyObj =
          req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
        const orgId =
          pickParam(query.organizationId) ||
          (typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined);
        return handleRemoveMember(userId, orgId, { headers });
      },
    };
  }

  match = pathname.match(/^\/api\/team\/roles\/([^/]+)$/);
  if (match) {
    const roleId = decodeURIComponent(match[1]);
    return {
      allowedMethods: ['PUT', 'DELETE'],
      handle: ({ req, query, headers }) => {
        if (req.method === 'DELETE') {
          return handleDeleteCustomRole(roleId, pickParam(query.organizationId), { headers });
        }
        return handleUpsertCustomRole(roleId, req.body, { headers });
      },
    };
  }

  match = pathname.match(/^\/api\/team\/templates\/([^/]+)$/);
  if (match) {
    const templateId = decodeURIComponent(match[1]);
    return {
      allowedMethods: 'DELETE',
      handle: ({ query, headers }) =>
        handleDeletePermissionTemplate(templateId, pickParam(query.organizationId), { headers }),
    };
  }

  return null;
}

export const CONSOLIDATED_API_ROUTE_LIST = Object.keys(API_ROUTES);

const SUBSCRIPTION_GATED_ROUTES = new Set<string>([
  '/api/ai/context',
  '/api/ai/conversations',
  '/api/ai/audit',
  '/api/ai/chat',
  '/api/ai/transcribe',
  '/api/ai/sync',
  '/api/ai/speak',
  '/api/communication/state',
  '/api/communication/action',
  '/api/communication/agents-config',
  '/api/communication/send',
  '/api/communication/autonomous',
  '/api/communication/handoff',
  '/api/goals/state',
  '/api/goals/action',
  '/api/boards/action',
]);

export async function dispatchVercelApiRequest(
  req: VercelRequestLike,
  res: VercelResponseLike,
): Promise<void> {
  const { pathname, query, cleanPathAndSearch } = resolveRequestRoute(req);
  const route = API_ROUTES[pathname] || resolveDynamicTeamRoute(pathname);

  if (!route) {
    await runVercelEndpoint(req, res, ['GET', 'POST', 'PUT', 'DELETE'], () => ({
      status: 404,
      body: {
        error: 'Endpoint de API não encontrado.',
        path: pathname,
      },
    }));
    return;
  }

  await runVercelEndpoint(req, res, route.allowedMethods, async ({ headers, signal }) => {
    if (SUBSCRIPTION_GATED_ROUTES.has(pathname)) {
      const bodyObj =
        req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
      const requestedOrgId =
        pickParam(query.organizationId) ||
        (typeof bodyObj?.organizationId === 'string' ? bodyObj.organizationId : undefined);
      const gate = await enforceWorkspaceSubscriptionGate({
        headers,
        requestedOrganizationId: requestedOrgId,
      });
      if (!gate.ok) {
        return gate.response;
      }
    }

    return route.handle({
      req,
      query,
      cleanPathAndSearch,
      headers,
      signal,
    });
  });
}
