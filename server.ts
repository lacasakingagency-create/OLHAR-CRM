import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  ApiResponseShape,
  handleGetAgents,
  handleGetAuditLogs,
  handleGetContext,
  handleGetConversations,
  handleGetHealth,
  handlePostChat,
  handlePostSpeak,
  handlePostSyncContext,
  handlePostTranscribe,
} from './src/server/ai/httpRouter.js';
import {
  buildAuthenticatedCorsHeaders,
  isAllowedOrigin,
} from './src/server/auth/authMiddleware.js';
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
} from './src/server/communication/communicationRouter.js';
import { attachVoiceMediaStreamServer } from './src/server/communication/voiceRealtimeBridge.js';
import {
  handleGetGoalsState,
  handleGetPortalOverview,
  handlePostGoalsAction,
  handlePostPortalAction,
} from './src/server/goals/goalsRouter.js';
import { handlePostBoardAction } from './src/server/boards/boardsRouter.js';
import {
  handleGetPortalSubscriptions,
  handleGetSubscriptionPlans,
  handleGetSubscriptionState,
  handlePostPaymentWebhook,
  handlePostPortalSubscriptionsAction,
  handlePostSubscriptionAction,
} from './src/server/subscriptions/subscriptionsRouter.js';
import { enforceWorkspaceSubscriptionGate } from './src/server/subscriptions/accessGate.js';
import {
  handleGetCheckoutOptions,
  handleGetPaymentCenterOverview,
  handlePostCreateCheckoutSession,
  handlePostPaymentCenterAction,
  handlePostUnifiedPaymentWebhook,
} from './src/server/payments/paymentCenterRouter.js';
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
} from './src/server/team/teamRouter.js';
import {
  requireAnyOrgPermission,
  requireOrgPermission,
  resolveBoardActionPermission,
  resolveCommActionPermission,
  resolveGoalsActionPermission,
} from './src/server/team/teamAuth.js';

const SUBSCRIPTION_GATED_API_PATHS = new Set<string>([
  '/ai/context',
  '/ai/conversations',
  '/ai/audit',
  '/ai/chat',
  '/ai/transcribe',
  '/ai/sync',
  '/ai/speak',
  '/communication/state',
  '/communication/action',
  '/communication/agents-config',
  '/communication/send',
  '/communication/autonomous',
  '/communication/handoff',
  '/goals/state',
  '/goals/action',
  '/boards/action',
]);

function sendApiResponse(res: express.Response, out: ApiResponseShape): void {
  if (out.headers) {
    for (const [k, v] of Object.entries(out.headers)) {
      res.setHeader(k, v);
    }
  }
  if (!res.headersSent) {
    if (typeof out.rawBody === 'string') {
      res.status(out.status).send(out.rawBody);
    } else {
      res.status(out.status).json(out.body);
    }
  }
}

function resolveRequestBaseUrl(req: express.Request): string {
  const envBase = process.env.TWILIO_WEBHOOK_BASE_URL?.trim();
  if (envBase) return envBase.replace(/\/+$/, '');
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string'
      ? protoHeader.split(',')[0].trim()
      : req.protocol || 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
  return `${proto}://${host}`;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const port = Number(process.env.PORT) || 3000;

  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );
  app.use(express.urlencoded({ extended: false }));

  app.use('/api', (req, res, next) => {
    const originHeader =
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const hostHeader =
      typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host']
        : typeof req.headers.host === 'string'
          ? req.headers.host
          : undefined;

    if (!isAllowedOrigin(originHeader, hostHeader)) {
      res.status(403).json({ error: 'Origem não autorizada.' });
      return;
    }

    const corsHeaders = buildAuthenticatedCorsHeaders(originHeader, hostHeader);
    for (const [key, val] of Object.entries(corsHeaders)) {
      res.setHeader(key, val);
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (SUBSCRIPTION_GATED_API_PATHS.has(req.path)) {
      const requestedOrgId =
        typeof req.query.organizationId === 'string'
          ? req.query.organizationId
          : req.body && typeof req.body.organizationId === 'string'
            ? req.body.organizationId
            : undefined;
      void enforceWorkspaceSubscriptionGate({
        headers: req.headers,
        requestedOrganizationId: requestedOrgId,
      }).then((gate) => {
        if (!gate.ok) {
          sendApiResponse(res, gate.response);
          return;
        }
        next();
      });
      return;
    }

    next();
  });

  app.get('/api/health', (_req, res) => {
    sendApiResponse(res, handleGetHealth());
  });

  app.get('/api/ai/agents', (_req, res) => {
    sendApiResponse(res, handleGetAgents());
  });

  app.get('/api/ai/context', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: orgId,
      module: 'brain',
      action: 'view',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const userId =
      typeof req.query.userId === 'string' ? req.query.userId : undefined;
    const out = await handleGetContext(orgId, userId, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/ai/conversations', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: orgId,
      module: 'brain',
      action: 'view',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handleGetConversations(
      {
        organizationId: orgId,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
        conversationId:
          typeof req.query.conversationId === 'string'
            ? req.query.conversationId
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.get('/api/ai/audit', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: orgId,
      module: 'audit',
      action: 'view',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handleGetAuditLogs(
      {
        organizationId: orgId,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/ai/chat', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'brain',
      action: 'create',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const out = await handlePostChat(req.body, {
      headers: req.headers,
      signal: controller.signal,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'brain',
      action: 'create',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostTranscribe(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  app.post('/api/ai/sync', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'brain',
      action: 'edit',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostSyncContext(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  app.post('/api/ai/speak', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'brain',
      action: 'view',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostSpeak(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  // --- AI COMMUNICATION ENGINE Routes ---
  app.get('/api/communication/state', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: orgId,
      module: 'communication',
      action: 'view',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handleGetCommunicationState(
      {
        organizationId: orgId,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
        agentId:
          typeof req.query.agentId === 'string' ? req.query.agentId : undefined,
        channelType:
          typeof req.query.channelType === 'string'
            ? req.query.channelType
            : undefined,
        period:
          typeof req.query.period === 'string' ? req.query.period : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/communication/action', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const reqPerm = resolveCommActionPermission(req.body);
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: reqPerm.module,
      action: reqPerm.action,
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostCommunicationUnifiedAction(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/communication/agents-config', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'communication',
      action: 'manage',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostCommunicationConfig(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/communication/send', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'communication',
      action: 'create',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostCommunicationSend(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/communication/autonomous', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'communication',
      action: 'manage',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostCommunicationAutonomous(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/communication/handoff', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: 'communication',
      action: 'assign',
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostCommunicationHandoff(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  // Webhooks Twilio WhatsApp & Voice (form-urlencoded ou JSON)
  app.post('/api/communication/webhooks/twilio-whatsapp', async (req, res) => {
    const base = resolveRequestBaseUrl(req);
    const out = await handleTwilioWhatsappWebhookHttp(
      req.body,
      `${base}${req.originalUrl}`,
      req.headers,
      req.query as Record<string, string | string[] | undefined>,
    );
    sendApiResponse(res, out);
  });

  app.all('/api/communication/webhooks/twilio-voice', async (req, res) => {
    const base = resolveRequestBaseUrl(req);
    const payload = req.method === 'GET' ? req.query : req.body;
    const out = await handleTwilioVoiceWebhookHttp(
      payload,
      `${base}${req.originalUrl}`,
      base,
      req.headers,
      req.query as Record<string, string | string[] | undefined>,
    );
    sendApiResponse(res, out);
  });

  app.post('/api/communication/webhooks/twilio-voice-turn', async (req, res) => {
    const base = resolveRequestBaseUrl(req);
    const out = await handleTwilioVoiceTurnWebhookHttp(
      req.body,
      base,
      req.query as Record<string, string | string[] | undefined>,
      undefined,
      req.headers,
      `${base}${req.originalUrl}`,
    );
    sendApiResponse(res, out);
  });

  app.post('/api/communication/webhooks/twilio-voice-status', async (req, res) => {
    const base = resolveRequestBaseUrl(req);
    const out = await handleTwilioVoiceStatusWebhookHttp(
      req.body,
      req.query as Record<string, string | string[] | undefined>,
      undefined,
      req.headers,
      `${base}${req.originalUrl}`,
    );
    sendApiResponse(res, out);
  });

  app.all('/api/communication/webhooks', async (req, res) => {
    const base = resolveRequestBaseUrl(req);
    const hook =
      typeof req.query.hook === 'string' ? req.query.hook : 'whatsapp';
    const q = req.query as Record<string, string | string[] | undefined>;

    if (hook === 'voice') {
      const out = await handleTwilioVoiceWebhookHttp(
        req.method === 'GET' ? req.query : req.body,
        `${base}${req.originalUrl}`,
        base,
        req.headers,
        q,
      );
      sendApiResponse(res, out);
      return;
    }
    if (hook === 'voice-turn') {
      const out = await handleTwilioVoiceTurnWebhookHttp(
        req.body,
        base,
        q,
        undefined,
        req.headers,
        `${base}${req.originalUrl}`,
      );
      sendApiResponse(res, out);
      return;
    }
    if (hook === 'voice-status') {
      const out = await handleTwilioVoiceStatusWebhookHttp(
        req.body,
        q,
        undefined,
        req.headers,
        `${base}${req.originalUrl}`,
      );
      sendApiResponse(res, out);
      return;
    }
    const out = await handleTwilioWhatsappWebhookHttp(
      req.body,
      `${base}${req.originalUrl}`,
      req.headers,
      q,
    );
    sendApiResponse(res, out);
  });

  // --- METAS, FATURAMENTO & PORTAL Routes ---
  app.get('/api/goals/state', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const perm = await requireAnyOrgPermission({
      headers: req.headers,
      requestedOrganizationId: orgId,
      requirements: [
        { module: 'goals', action: 'view' },
        { module: 'reports', action: 'view' },
      ],
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handleGetGoalsState(
      {
        organizationId: orgId,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
        periodStart:
          typeof req.query.periodStart === 'string'
            ? req.query.periodStart
            : undefined,
        periodEnd:
          typeof req.query.periodEnd === 'string'
            ? req.query.periodEnd
            : undefined,
        companyId:
          typeof req.query.companyId === 'string'
            ? req.query.companyId
            : undefined,
        branchId:
          typeof req.query.branchId === 'string'
            ? req.query.branchId
            : undefined,
        departmentId:
          typeof req.query.departmentId === 'string'
            ? req.query.departmentId
            : undefined,
        teamId:
          typeof req.query.teamId === 'string' ? req.query.teamId : undefined,
        sellerUserId:
          typeof req.query.sellerUserId === 'string'
            ? req.query.sellerUserId
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/goals/action', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const reqPerm = resolveGoalsActionPermission(req.body);
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: reqPerm.module,
      action: reqPerm.action,
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const out = await handlePostGoalsAction(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  app.get('/api/portal/overview', async (req, res) => {
    const out = await handleGetPortalOverview(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/portal/action', async (req, res) => {
    const out = await handlePostPortalAction(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  app.post('/api/boards/action', async (req, res) => {
    const requestedOrgId =
      req.body && typeof req.body.organizationId === 'string'
        ? req.body.organizationId
        : undefined;
    const reqPerm = resolveBoardActionPermission(req.body);
    const perm = await requireOrgPermission({
      headers: req.headers,
      requestedOrganizationId: requestedOrgId,
      module: reqPerm.module,
      action: reqPerm.action,
    });
    if (!perm.ok) {
      sendApiResponse(res, perm.response);
      return;
    }
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const out = await handlePostBoardAction(req.body, {
      headers: req.headers,
      signal: controller.signal,
    });
    sendApiResponse(res, out);
  });

  // --- Subscrições, Planos e Pagamentos ---
  app.get('/api/subscriptions/plans', async (_req, res) => {
    const out = await handleGetSubscriptionPlans();
    sendApiResponse(res, out);
  });

  app.get('/api/subscriptions/state', async (req, res) => {
    const out = await handleGetSubscriptionState(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/subscriptions/action', async (req, res) => {
    const out = await handlePostSubscriptionAction(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/subscriptions/webhook', async (req, res) => {
    const p =
      typeof req.query.provider === 'string' ? req.query.provider : 'stripe';
    const provider: 'stripe' | 'emis_mcx' | 'pix' =
      p === 'emis_mcx' || p === 'pix' ? p : 'stripe';
    const sig =
      typeof req.headers['stripe-signature'] === 'string'
        ? req.headers['stripe-signature']
        : typeof req.headers['x-webhook-signature'] === 'string'
          ? req.headers['x-webhook-signature']
          : undefined;
    const rawBody =
      typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const out = await handlePostPaymentWebhook({
      provider,
      rawBody,
      signatureHeader: sig,
      body: req.body,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/portal/subscriptions', async (req, res) => {
    const out = await handleGetPortalSubscriptions(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/portal/subscriptions/action', async (req, res) => {
    const out = await handlePostPortalSubscriptionsAction(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  // --- ABIZMAR Payment Center & Global Checkout ---
  app.get('/api/payments/checkout-options', async (req, res) => {
    const out = await handleGetCheckoutOptions(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        countryCode:
          typeof req.query.countryCode === 'string'
            ? req.query.countryCode
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/payments/checkout/session', async (req, res) => {
    const out = await handlePostCreateCheckoutSession(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/payments/webhook', async (req, res) => {
    const p =
      typeof req.query.provider === 'string' ? req.query.provider : 'stripe';
    const provider: 'stripe' | 'paypal' | 'airtm' | 'emis_mcx' | 'pix' =
      p === 'paypal' || p === 'airtm' || p === 'emis_mcx' || p === 'pix'
        ? p
        : 'stripe';
    const sig =
      typeof req.headers['stripe-signature'] === 'string'
        ? req.headers['stripe-signature']
        : typeof req.headers['x-webhook-signature'] === 'string'
          ? req.headers['x-webhook-signature']
          : undefined;
    const rawBody =
      (req as express.Request & { rawBody?: string }).rawBody ??
      (typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const out = await handlePostUnifiedPaymentWebhook({
      provider,
      rawBody,
      signatureHeader: sig,
      body: req.body,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/portal/payment-center', async (req, res) => {
    const out = await handleGetPaymentCenterOverview(
      {
        range: typeof req.query.range === 'string' ? req.query.range : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        country: typeof req.query.country === 'string' ? req.query.country : undefined,
        currency: typeof req.query.currency === 'string' ? req.query.currency : undefined,
        gateway: typeof req.query.gateway === 'string' ? req.query.gateway : undefined,
        plan: typeof req.query.plan === 'string' ? req.query.plan : undefined,
        organizationId:
          typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/portal/payment-center/action', async (req, res) => {
    const out = await handlePostPaymentCenterAction(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  // --- Equipa, Convites, Funções e Permissões (RBAC) ---
  app.get('/api/team/me-permissions', async (req, res) => {
    const out = await handleGetMyPermissions(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.get('/api/team/state', async (req, res) => {
    const out = await handleGetTeamState(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/team/audit', async (req, res) => {
    const out = await handleLogTeamAuditEvent(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/invitations', async (req, res) => {
    const out = await handleCreateInvitation(req.body, {
      headers: req.headers,
      baseUrl: resolveRequestBaseUrl(req),
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/invitations/:id/resend', async (req, res) => {
    const out = await handleResendInvitation(req.params.id, req.body, {
      headers: req.headers,
      baseUrl: resolveRequestBaseUrl(req),
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/invitations/:id/cancel', async (req, res) => {
    const out = await handleCancelInvitation(req.params.id, req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/invitations/validate', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const out = await handleValidateInvitationToken(token, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/invitations/accept', async (req, res) => {
    const out = await handleAcceptInvitation(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/invitations/mine', async (req, res) => {
    const out = await handleListMyPendingInvitations({
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/invitations/accept-by-id', async (req, res) => {
    const out = await handleAcceptPendingInvitationById(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/members/:userId/update', async (req, res) => {
    const out = await handleUpdateMember(req.params.userId, req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/members/:userId/status', async (req, res) => {
    const out = await handleUpdateMemberStatus(req.params.userId, req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.delete('/api/team/members/:userId', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : req.body && typeof req.body.organizationId === 'string'
          ? req.body.organizationId
          : undefined;
    const out = await handleRemoveMember(req.params.userId, orgId, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/roles', async (req, res) => {
    const out = await handleUpsertCustomRole(null, req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.put('/api/team/roles/:id', async (req, res) => {
    const out = await handleUpsertCustomRole(req.params.id, req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.delete('/api/team/roles/:id', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const out = await handleDeleteCustomRole(req.params.id, orgId, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/team/templates', async (req, res) => {
    const out = await handleCreatePermissionTemplate(req.body, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.delete('/api/team/templates/:id', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const out = await handleDeletePermissionTemplate(req.params.id, orgId, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build dist/ não encontrado.');
      }
    });
  }

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(`Abizmar + AI Communication server listening on port ${port}`);
  });
  attachVoiceMediaStreamServer(httpServer);
}

void startServer();
