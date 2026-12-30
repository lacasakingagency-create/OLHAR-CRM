import type {
  CommLanguage,
  CommunicationIntegrationStatus,
} from '../../features/communication/types/communication.js';
import { getSupabaseServerConfig } from '../auth/authMiddleware.js';
import { normalizePhoneE164, toTwilioWhatsappAddress } from './twilioSecurity.js';

function isOpenAiKeyPresent(): boolean {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_OPENAI_API_KEY');
}

function isGeminiKeyPresent(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function isClaudeKeyPresent(): boolean {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_ANTHROPIC_API_KEY');
}

export interface TwilioServerCredentials {
  accountSid: string;
  authToken: string;
  whatsappNumber?: string;
  voiceNumber?: string;
  webhookBaseUrl?: string;
}

export function getTwilioAuthToken(): string {
  return process.env.TWILIO_AUTH_TOKEN?.trim() || '';
}

export function getTwilioServerCredentials(): TwilioServerCredentials | null {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() || '';
  const authToken = getTwilioAuthToken();
  if (!accountSid || !authToken) return null;

  return {
    accountSid,
    authToken,
    whatsappNumber: process.env.TWILIO_WHATSAPP_NUMBER?.trim() || undefined,
    voiceNumber: process.env.TWILIO_VOICE_NUMBER?.trim() || undefined,
    webhookBaseUrl:
      process.env.TWILIO_WEBHOOK_BASE_URL?.trim() ||
      (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? process.env.APP_URL.trim()
        : undefined),
  };
}

export function getTwilioIntegrationStatus(): CommunicationIntegrationStatus {
  const creds = getTwilioServerCredentials();
  const openaiConfigured = isOpenAiKeyPresent();
  const geminiConfigured = isGeminiKeyPresent();
  const claudeConfigured = isClaudeKeyPresent();
  const supabaseConfigured = getSupabaseServerConfig() !== null;

  return {
    twilioWhatsappConfigured: Boolean(creds && creds.whatsappNumber),
    twilioVoiceConfigured: Boolean(creds && creds.voiceNumber),
    openaiRealtimeConfigured: openaiConfigured,
    openaiApiConfigured: openaiConfigured,
    geminiFallbackConfigured: geminiConfigured,
    claudeApiConfigured: claudeConfigured,
    supabasePersistenceConfigured: supabaseConfigured,
    configuredWhatsappNumber: creds?.whatsappNumber
      ? normalizePhoneE164(creds.whatsappNumber)
      : undefined,
    configuredVoiceNumber: creds?.voiceNumber
      ? normalizePhoneE164(creds.voiceNumber)
      : undefined,
    webhookBaseUrl: creds?.webhookBaseUrl,
  };
}

export interface TwilioSendResult {
  sent: boolean;
  notConfigured?: boolean;
  externalSid?: string;
  error?: string;
  estimatedCostUsd: number;
}

export async function sendTwilioWhatsAppMessage(params: {
  toPhoneE164: string;
  fromWhatsappNumber?: string;
  body: string;
  contentSid?: string;
  contentVariables?: Record<string, string>;
  statusCallbackUrl?: string;
}): Promise<TwilioSendResult> {
  const creds = getTwilioServerCredentials();
  const fromRaw = params.fromWhatsappNumber || creds?.whatsappNumber || '';
  if (!creds || !fromRaw) {
    return {
      sent: false,
      notConfigured: true,
      error:
        'Twilio WhatsApp não configurado no servidor (defina TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN e TWILIO_WHATSAPP_NUMBER).',
      estimatedCostUsd: 0,
    };
  }

  const form = new URLSearchParams();
  form.set('From', toTwilioWhatsappAddress(fromRaw));
  form.set('To', toTwilioWhatsappAddress(params.toPhoneE164));

  if (params.contentSid) {
    form.set('ContentSid', params.contentSid);
    if (params.contentVariables) {
      form.set('ContentVariables', JSON.stringify(params.contentVariables));
    }
  } else {
    form.set('Body', params.body);
  }

  if (params.statusCallbackUrl) {
    form.set('StatusCallback', params.statusCallbackUrl);
  }

  const authHeader = Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString(
    'base64',
  );
  const url = `https://api.twilio.com/2010-04-01/Accounts/${creds.accountSid}/Messages.json`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };
    if (!res.ok) {
      return {
        sent: false,
        error: data.message || `Twilio HTTP ${res.status}`,
        estimatedCostUsd: 0,
      };
    }
    return {
      sent: true,
      externalSid: data.sid,
      estimatedCostUsd: 0.005,
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Falha de rede ao contactar Twilio.',
      estimatedCostUsd: 0,
    };
  }
}

export async function createTwilioOutboundCall(params: {
  toPhoneE164: string;
  fromVoiceNumber?: string;
  twimlUrl: string;
  statusCallbackUrl?: string;
}): Promise<TwilioSendResult> {
  const creds = getTwilioServerCredentials();
  const fromRaw = params.fromVoiceNumber || creds?.voiceNumber || '';
  if (!creds || !fromRaw) {
    return {
      sent: false,
      notConfigured: true,
      error:
        'Twilio Voice não configurado no servidor (defina TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN e TWILIO_VOICE_NUMBER).',
      estimatedCostUsd: 0,
    };
  }

  const form = new URLSearchParams();
  form.set('From', normalizePhoneE164(fromRaw));
  form.set('To', normalizePhoneE164(params.toPhoneE164));
  form.set('Url', params.twimlUrl);
  if (params.statusCallbackUrl) {
    form.set('StatusCallback', params.statusCallbackUrl);
    form.set('StatusCallbackEvent', 'initiated ringing answered completed');
  }

  const authHeader = Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString(
    'base64',
  );
  const url = `https://api.twilio.com/2010-04-01/Accounts/${creds.accountSid}/Calls.json`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = (await res.json().catch(() => ({}))) as {
      sid?: string;
      message?: string;
    };
    if (!res.ok) {
      return {
        sent: false,
        error: data.message || `Twilio Voice HTTP ${res.status}`,
        estimatedCostUsd: 0,
      };
    }
    return {
      sent: true,
      externalSid: data.sid,
      estimatedCostUsd: 0.014,
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Falha de rede ao iniciar chamada Twilio.',
      estimatedCostUsd: 0,
    };
  }
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function mapCommLangToTwilioSpeechLang(lang: CommLanguage): string {
  switch (lang) {
    case 'pt-AO':
    case 'pt-PT':
      return 'pt-PT';
    case 'pt-BR':
      return 'pt-BR';
    case 'en-GB':
      return 'en-GB';
    case 'en-US':
    default:
      return 'en-US';
  }
}

export function buildRealtimeStreamTwiml(params: {
  streamWssUrl: string;
  callId: string;
  organizationId: string;
  agentId: string;
  language: CommLanguage;
}): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    '  <Connect>',
    `    <Stream url="${escapeXml(params.streamWssUrl)}">`,
    `      <Parameter name="callId" value="${escapeXml(params.callId)}" />`,
    `      <Parameter name="organizationId" value="${escapeXml(params.organizationId)}" />`,
    `      <Parameter name="agentId" value="${escapeXml(params.agentId)}" />`,
    `      <Parameter name="language" value="${escapeXml(params.language)}" />`,
    '    </Stream>',
    '  </Connect>',
    '</Response>',
  ].join('\n');
}

export function buildConversationalGatherTwiml(params: {
  spokenReply: string;
  actionUrl: string;
  language: CommLanguage;
  hangup?: boolean;
  transferToPhoneE164?: string;
}): string {
  const twLang = mapCommLangToTwilioSpeechLang(params.language);
  const voice = twLang.startsWith('pt') ? 'Polly.Ines' : 'Polly.Joanna';

  if (params.transferToPhoneE164) {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `  <Say language="${twLang}" voice="${voice}">${escapeXml(params.spokenReply)}</Say>`,
      `  <Dial>${escapeXml(normalizePhoneE164(params.transferToPhoneE164))}</Dial>`,
      '</Response>',
    ].join('\n');
  }

  if (params.hangup) {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `  <Say language="${twLang}" voice="${voice}">${escapeXml(params.spokenReply)}</Say>`,
      '  <Hangup />',
      '</Response>',
    ].join('\n');
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Gather input="speech" speechTimeout="auto" language="${twLang}" action="${escapeXml(params.actionUrl)}" method="POST">`,
    `    <Say language="${twLang}" voice="${voice}">${escapeXml(params.spokenReply)}</Say>`,
    '  </Gather>',
    '</Response>',
  ].join('\n');
}
