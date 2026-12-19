import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';
import {
  handleTwilioVoiceStatusWebhookHttp,
  handleTwilioVoiceTurnWebhookHttp,
  handleTwilioVoiceWebhookHttp,
  handleTwilioWhatsappWebhookHttp,
} from '../../src/server/communication/communicationRouter.js';

function pickParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, ['GET', 'POST'], ({ headers }) => {
    const envBase = process.env.TWILIO_WEBHOOK_BASE_URL?.trim();
    const protoRaw = headers['x-forwarded-proto'];
    const proto =
      typeof protoRaw === 'string' ? protoRaw.split(',')[0].trim() : 'https';
    const hostRaw = headers['x-forwarded-host'] || headers.host || 'localhost';
    const host = Array.isArray(hostRaw) ? hostRaw[0] : hostRaw;
    const base = envBase ? envBase.replace(/\/+$/, '') : `${proto}://${host}`;
    const fullUrl = `${base}${req.url || '/api/communication/webhooks'}`;
    const hook = pickParam(req.query?.hook) || 'whatsapp';

    if (hook === 'voice') {
      return handleTwilioVoiceWebhookHttp(
        req.method === 'GET' ? req.query : req.body,
        fullUrl,
        base,
        headers,
        req.query,
      );
    }
    if (hook === 'voice-turn') {
      return handleTwilioVoiceTurnWebhookHttp(
        req.body,
        base,
        req.query,
        undefined,
        headers,
        fullUrl,
      );
    }
    if (hook === 'voice-status') {
      return handleTwilioVoiceStatusWebhookHttp(
        req.body,
        req.query,
        undefined,
        headers,
        fullUrl,
      );
    }
    return handleTwilioWhatsappWebhookHttp(
      req.body,
      fullUrl,
      headers,
      req.query,
    );
  });
}
