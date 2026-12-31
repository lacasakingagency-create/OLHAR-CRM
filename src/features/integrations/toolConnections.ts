import type { CommunicationIntegrationStatus } from '../communication/types/communication';

export type ToolId =
  | 'whatsapp'
  | 'gmail'
  | 'meta_ads'
  | 'google_ads'
  | 'tiktok_ads'
  | 'linkedin_ads'
  | 'calendar'
  | 'twilio_voice'
  | 'gemini'
  | 'claude'
  | 'openai';

export interface ToolFieldSpec {
  key: string;
  label: string;
  placeholder: string;
  type: 'text' | 'tel' | 'email' | 'url' | 'select';
  required?: boolean;
  helper?: string;
  options?: { value: string; label: string }[];
}

export interface ToolDefinition {
  id: ToolId;
  name: string;
  shortName: string;
  category:
    | 'Mensagens & Atendimento'
    | 'Email Institucional'
    | 'Publicidade Paga'
    | 'Agenda & Visitas'
    | 'Voz & Chamadas'
    | 'Inteligência Artificial';
  description: string;
  modalIntro: string;
  securityNote: string;
  fields: ToolFieldSpec[];
  summaryFieldKey: string;
  serverKeyLabel?: string;
  campaignChannelId?: string;
}

export interface SavedToolConnection {
  toolId: ToolId;
  enabled: boolean;
  fields: Record<string, string>;
  connectedAt: number;
  updatedAt: number;
}

export type ToolConnectionsMap = Partial<Record<ToolId, SavedToolConnection>>;

export const TOOL_CATALOG: ToolDefinition[] = [
  {
    id: 'whatsapp',
    name: 'WhatsApp Business Cloud API',
    shortName: 'WhatsApp',
    category: 'Mensagens & Atendimento',
    description:
      'Envio e receção de mensagens comerciais e campanhas diretas com o número registado da empresa.',
    modalIntro:
      'Introduza o número de WhatsApp Business cadastrado e os dados da conta para vincular o canal ao CRM e às campanhas.',
    securityNote:
      'Tokens de acesso, segredo do webhook e chaves Meta/Twilio permanecem exclusivamente no servidor.',
    summaryFieldKey: 'phoneNumber',
    serverKeyLabel: 'TWILIO_WHATSAPP_NUMBER / WHATSAPP_TOKEN',
    campaignChannelId: 'whatsapp',
    fields: [
      {
        key: 'phoneNumber',
        label: 'Número de WhatsApp cadastrado',
        placeholder: '+244 923 000 000',
        type: 'tel',
        required: true,
        helper: 'Inclua o código do país (ex.: +244, +351, +55).',
      },
      {
        key: 'businessName',
        label: 'Nome exibido na conta Business',
        placeholder: 'Ex.: Abizmar Comercial',
        type: 'text',
        required: true,
      },
      {
        key: 'phoneNumberId',
        label: 'Phone Number ID / Canal Meta (opcional)',
        placeholder: 'Ex.: 109482736451',
        type: 'text',
      },
      {
        key: 'wabaId',
        label: 'WhatsApp Business Account ID (opcional)',
        placeholder: 'Ex.: 293847561029',
        type: 'text',
      },
    ],
  },
  {
    id: 'gmail',
    name: 'Email / Gmail (Google OAuth)',
    shortName: 'Email / Gmail',
    category: 'Email Institucional',
    description:
      'Envio institucional, campanhas de email marketing e sincronização de respostas comerciais.',
    modalIntro:
      'Registe o endereço de email remetente e o nome comercial que serão utilizados nas campanhas e no atendimento.',
    securityNote:
      'Palavras-passe SMTP e segredos OAuth do Google nunca são guardados no navegador.',
    summaryFieldKey: 'senderEmail',
    serverKeyLabel: 'GOOGLE_OAUTH_CLIENT / SMTP_CREDENTIALS',
    campaignChannelId: 'email',
    fields: [
      {
        key: 'senderEmail',
        label: 'Email cadastrado / remetente',
        placeholder: 'comercial@empresa.com',
        type: 'email',
        required: true,
      },
      {
        key: 'displayName',
        label: 'Nome do remetente',
        placeholder: 'Ex.: Equipa Abizmar',
        type: 'text',
        required: true,
      },
      {
        key: 'replyTo',
        label: 'Email de resposta (Reply-To, opcional)',
        placeholder: 'atendimento@empresa.com',
        type: 'email',
      },
      {
        key: 'provider',
        label: 'Tipo de integração',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'gmail_oauth', label: 'Google Workspace / Gmail OAuth' },
          { value: 'smtp_domain', label: 'Email corporativo / Domínio próprio' },
        ],
      },
    ],
  },
  {
    id: 'meta_ads',
    name: 'Meta Ads (Facebook & Instagram)',
    shortName: 'Meta Ads',
    category: 'Publicidade Paga',
    description:
      'Criação e gestão de campanhas de captação, reconhecimento e conversão no Facebook e Instagram.',
    modalIntro:
      'Indique os identificadores da sua conta de anúncios Meta para vincular campanhas criadas no ABIZMAR CRM.',
    securityNote:
      'O Access Token da Meta Marketing API e o App Secret são configurados exclusivamente no servidor.',
    summaryFieldKey: 'adAccountId',
    serverKeyLabel: 'META_ADS_ACCESS_TOKEN',
    campaignChannelId: 'meta_ads',
    fields: [
      {
        key: 'adAccountId',
        label: 'ID da Conta de Anúncios (Ad Account ID)',
        placeholder: 'act_123456789012345',
        type: 'text',
        required: true,
        helper: 'Disponível no Gestor de Negócios da Meta.',
      },
      {
        key: 'businessId',
        label: 'Business Manager ID',
        placeholder: 'Ex.: 987654321098',
        type: 'text',
      },
      {
        key: 'pageOrInstagram',
        label: 'Página Facebook / @Instagram',
        placeholder: 'Ex.: @abizmar.oficial',
        type: 'text',
        required: true,
      },
      {
        key: 'pixelId',
        label: 'Meta Pixel ID (opcional)',
        placeholder: 'Ex.: 456789123456789',
        type: 'text',
      },
      {
        key: 'currency',
        label: 'Moeda da conta',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'AOA', label: 'AOA (Kz)' },
          { value: 'EUR', label: 'EUR (€)' },
          { value: 'USD', label: 'USD ($)' },
          { value: 'BRL', label: 'BRL (R$)' },
        ],
      },
    ],
  },
  {
    id: 'google_ads',
    name: 'Google Ads',
    shortName: 'Google Ads',
    category: 'Publicidade Paga',
    description:
      'Campanhas de Pesquisa, Display e YouTube ligadas aos objetivos e leads do CRM.',
    modalIntro:
      'Configure o Customer ID da sua conta Google Ads para preparar e organizar campanhas diretamente na plataforma.',
    securityNote:
      'Developer Token, Client Secret e Refresh Token permanecem protegidos exclusivamente no servidor.',
    summaryFieldKey: 'customerId',
    serverKeyLabel: 'GOOGLE_ADS_DEVELOPER_TOKEN',
    campaignChannelId: 'google_ads',
    fields: [
      {
        key: 'customerId',
        label: 'Customer ID (Google Ads)',
        placeholder: '123-456-7890',
        type: 'text',
        required: true,
        helper: 'Formato habitual XXX-XXX-XXXX no topo da conta Google Ads.',
      },
      {
        key: 'accountEmail',
        label: 'Email administrador da conta',
        placeholder: 'marketing@empresa.com',
        type: 'email',
        required: true,
      },
      {
        key: 'mccId',
        label: 'Manager / MCC ID (opcional)',
        placeholder: '987-654-3210',
        type: 'text',
      },
      {
        key: 'conversionTag',
        label: 'ID de conversão / GA4 (opcional)',
        placeholder: 'AW-123456789 / G-XXXX',
        type: 'text',
      },
    ],
  },
  {
    id: 'tiktok_ads',
    name: 'TikTok Ads Manager',
    shortName: 'TikTok Ads',
    category: 'Publicidade Paga',
    description:
      'Campanhas de vídeo curto, geração de leads e tráfego pago no TikTok for Business.',
    modalIntro:
      'Associe o Advertiser ID da sua conta TikTok Ads para vincular campanhas e orçamentos no ABIZMAR.',
    securityNote:
      'O Access Token do TikTok Marketing API é gerido apenas nas variáveis seguras do servidor.',
    summaryFieldKey: 'advertiserId',
    serverKeyLabel: 'TIKTOK_ADS_ACCESS_TOKEN',
    campaignChannelId: 'tiktok_ads',
    fields: [
      {
        key: 'advertiserId',
        label: 'Advertiser ID (TikTok Ads)',
        placeholder: '7123456789012345678',
        type: 'text',
        required: true,
      },
      {
        key: 'businessCenterId',
        label: 'Business Center ID (opcional)',
        placeholder: 'Ex.: 698765432109876',
        type: 'text',
      },
      {
        key: 'handle',
        label: 'Perfil TikTok associado',
        placeholder: '@empresa',
        type: 'text',
      },
      {
        key: 'pixelCode',
        label: 'TikTok Pixel Code (opcional)',
        placeholder: 'Ex.: C1A2B3C4D5E6',
        type: 'text',
      },
    ],
  },
  {
    id: 'linkedin_ads',
    name: 'LinkedIn Ads',
    shortName: 'LinkedIn Ads',
    category: 'Publicidade Paga',
    description:
      'Campanhas B2B segmentadas por cargo, setor e decisores empresariais.',
    modalIntro:
      'Registe a conta de anúncios LinkedIn Campaign Manager para estruturar campanhas B2B.',
    securityNote:
      'Tokens OAuth do LinkedIn Marketing Solutions são mantidos exclusivamente no servidor.',
    summaryFieldKey: 'adAccountId',
    serverKeyLabel: 'LINKEDIN_ADS_ACCESS_TOKEN',
    campaignChannelId: 'linkedin_ads',
    fields: [
      {
        key: 'adAccountId',
        label: 'ID da Conta de Anúncios LinkedIn',
        placeholder: 'Ex.: 508123456',
        type: 'text',
        required: true,
      },
      {
        key: 'companyPage',
        label: 'URL da Página da Empresa',
        placeholder: 'https://linkedin.com/company/empresa',
        type: 'url',
      },
      {
        key: 'insightTagId',
        label: 'Insight Tag ID (opcional)',
        placeholder: 'Ex.: 1234567',
        type: 'text',
      },
    ],
  },
  {
    id: 'twilio_voice',
    name: 'Telefonia (SIP / VoIP) da Twilio',
    shortName: 'Telefone / VoIP',
    category: 'Voz & Chamadas',
    description:
      'Fornecedor de voz para chamadas recebidas, efetuadas e encaminhamento comercial.',
    modalIntro:
      'Indique o número principal de saída (Caller ID) e a configuração de encaminhamento telefónico.',
    securityNote:
      'Account SID e Auth Token da Twilio ficam guardados exclusivamente nas variáveis de ambiente do servidor.',
    summaryFieldKey: 'voiceNumber',
    serverKeyLabel: 'TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN',
    campaignChannelId: 'telefone_sms',
    fields: [
      {
        key: 'voiceNumber',
        label: 'Número Caller ID / Voz cadastrado',
        placeholder: '+244 222 000 000',
        type: 'tel',
        required: true,
      },
      {
        key: 'sipLabel',
        label: 'Etiqueta da linha / Trunk SIP (opcional)',
        placeholder: 'Ex.: Linha Comercial Angola',
        type: 'text',
      },
      {
        key: 'routingMode',
        label: 'Encaminhamento de chamadas',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'commercial_team', label: 'Equipa comercial (round-robin)' },
          { value: 'ai_triage', label: 'Triagem inicial com IA + handoff' },
          { value: 'direct_manager', label: 'Gestor principal' },
        ],
      },
    ],
  },
  {
    id: 'calendar',
    name: 'Google Calendar (OAuth)',
    shortName: 'Google Calendar',
    category: 'Agenda & Visitas',
    description:
      'Sincronização de visitas comerciais, reuniões e demonstrações com a agenda interna.',
    modalIntro:
      'Indique a conta Google Calendar principal e a duração padrão das reuniões comerciais.',
    securityNote:
      'O consentimento OAuth e os tokens de calendário são geridos de forma segura no servidor.',
    summaryFieldKey: 'calendarEmail',
    serverKeyLabel: 'GOOGLE_CALENDAR_OAUTH',
    fields: [
      {
        key: 'calendarEmail',
        label: 'Email do calendário principal',
        placeholder: 'agenda@empresa.com',
        type: 'email',
        required: true,
      },
      {
        key: 'timezone',
        label: 'Fuso horário',
        placeholder: 'Africa/Luanda',
        type: 'text',
      },
      {
        key: 'defaultDuration',
        label: 'Duração padrão da reunião',
        placeholder: '',
        type: 'select',
        options: [
          { value: '30', label: '30 minutos' },
          { value: '45', label: '45 minutos' },
          { value: '60', label: '60 minutos' },
        ],
      },
    ],
  },
  {
    id: 'gemini',
    name: 'Google Gemini AI',
    shortName: 'Gemini AI',
    category: 'Inteligência Artificial',
    description:
      'Motor de IA via proxy seguro /api/ai sem exposição de chaves no navegador.',
    modalIntro:
      'Defina o modelo preferencial e o idioma padrão para os agentes que utilizam Google Gemini.',
    securityNote:
      'A variável GEMINI_API_KEY é lida exclusivamente no backend. Nunca insira chaves privadas aqui.',
    summaryFieldKey: 'preferredModel',
    serverKeyLabel: 'GEMINI_API_KEY',
    fields: [
      {
        key: 'preferredModel',
        label: 'Modelo preferencial',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Recomendado)' },
          { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
        ],
      },
      {
        key: 'language',
        label: 'Idioma de resposta padrão',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'pt-PT', label: 'Português (PT / AO)' },
          { value: 'pt-BR', label: 'Português (BR)' },
          { value: 'en-US', label: 'English (US)' },
        ],
      },
    ],
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    category: 'Inteligência Artificial',
    description:
      'Provedor alternativo opcional para redação comercial, propostas e análise estratégica.',
    modalIntro:
      'Configure as preferências do motor Anthropic Claude para uso nos agentes do ABIZMAR BRAIN.',
    securityNote:
      'A variável ANTHROPIC_API_KEY permanece protegida exclusivamente no backend.',
    summaryFieldKey: 'preferredModel',
    serverKeyLabel: 'ANTHROPIC_API_KEY',
    fields: [
      {
        key: 'preferredModel',
        label: 'Modelo preferencial',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        ],
      },
      {
        key: 'usageNote',
        label: 'Uso principal (opcional)',
        placeholder: 'Ex.: Redação de propostas e análise comercial',
        type: 'text',
      },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    shortName: 'OpenAI',
    category: 'Inteligência Artificial',
    description:
      'Provedor alternativo opcional via proxy seguro para chat, voz e síntese.',
    modalIntro:
      'Defina o modelo preferencial OpenAI utilizado pelo servidor quando OPENAI_API_KEY estiver ativa.',
    securityNote:
      'A variável OPENAI_API_KEY é configurada exclusivamente no servidor.',
    summaryFieldKey: 'preferredModel',
    serverKeyLabel: 'OPENAI_API_KEY',
    fields: [
      {
        key: 'preferredModel',
        label: 'Modelo preferencial',
        placeholder: '',
        type: 'select',
        options: [
          { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
          { value: 'gpt-4o', label: 'GPT-4o' },
          { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
        ],
      },
    ],
  },
];

export function getToolDefinition(toolId: ToolId): ToolDefinition {
  return TOOL_CATALOG.find((t) => t.id === toolId) || TOOL_CATALOG[0];
}

function getStorageKey(scope: string): string {
  return `abizmar_tool_connections_v1:${scope || 'default'}`;
}

export function loadToolConnections(scope: string): ToolConnectionsMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(scope));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ToolConnectionsMap) : {};
  } catch {
    return {};
  }
}

export function saveToolConnection(
  scope: string,
  connection: SavedToolConnection,
): ToolConnectionsMap {
  const current = loadToolConnections(scope);
  const next: ToolConnectionsMap = {
    ...current,
    [connection.toolId]: connection,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getStorageKey(scope), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('abizmar:tools-updated', { detail: { scope } }));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function removeToolConnection(
  scope: string,
  toolId: ToolId,
): ToolConnectionsMap {
  const current = loadToolConnections(scope);
  const next: ToolConnectionsMap = { ...current };
  delete next[toolId];
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getStorageKey(scope), JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('abizmar:tools-updated', { detail: { scope } }));
    } catch {
      // ignore quota errors
    }
  }
  return next;
}

export function resolveToolDisplayState(
  toolId: ToolId,
  connections: ToolConnectionsMap,
  serverStatus: CommunicationIntegrationStatus | null,
): {
  status: 'connected' | 'pending_server' | 'disconnected';
  label: string;
  accountSummary?: string;
  serverConfigured: boolean;
} {
  const saved = connections[toolId];
  const def = getToolDefinition(toolId);
  const savedSummary =
    saved?.enabled && saved.fields[def.summaryFieldKey]?.trim()
      ? saved.fields[def.summaryFieldKey].trim()
      : undefined;

  let serverConfigured = false;
  let serverDetail: string | undefined;

  if (toolId === 'whatsapp') {
    serverConfigured = Boolean(serverStatus?.twilioWhatsappConfigured);
    serverDetail = serverStatus?.configuredWhatsappNumber;
  } else if (toolId === 'twilio_voice') {
    serverConfigured = Boolean(serverStatus?.twilioVoiceConfigured);
    serverDetail = serverStatus?.configuredVoiceNumber;
  } else if (toolId === 'gemini') {
    serverConfigured = Boolean(serverStatus?.geminiFallbackConfigured);
  } else if (toolId === 'claude') {
    serverConfigured = Boolean(serverStatus?.claudeApiConfigured);
  } else if (toolId === 'openai') {
    serverConfigured = Boolean(serverStatus?.openaiApiConfigured);
  }

  const accountSummary = savedSummary || serverDetail;

  if (serverConfigured) {
    return {
      status: 'connected',
      label: 'Conectada',
      accountSummary,
      serverConfigured: true,
    };
  }

  if (saved?.enabled) {
    return {
      status: 'pending_server',
      label: 'Conta vinculada',
      accountSummary,
      serverConfigured: false,
    };
  }

  return {
    status: 'disconnected',
    label: 'Não conectada',
    accountSummary: undefined,
    serverConfigured: false,
  };
}
