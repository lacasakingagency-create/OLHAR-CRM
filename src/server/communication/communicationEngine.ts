import type {
  AgentId,
  IsolatedLeadRecord,
} from '../../features/ai/types/ai.js';
import type {
  AgentCommunicationConfig,
  AutonomousMissionRun,
  AutonomousMissionStep,
  CommChannelType,
  CommLanguage,
  CommunicationAuditLog,
  CommunicationBudgetPolicy,
  CommunicationCall,
  CommunicationChannel,
  CommunicationConsent,
  CommunicationConversation,
  CommunicationHandoff,
  CommunicationMessage,
  CommunicationTemplate,
  ProductScope,
} from '../../features/communication/types/communication.js';
import { getAgentById } from '../ai/agents/definitions.js';
import { sharedLiveWorkspaceRepo } from '../ai/liveWorkspaceStore.js';
import type { AiPersistenceRepository } from '../ai/supabaseContracts.js';
import { redactSensitiveText } from '../auth/authMiddleware.js';
import {
  AiModelProvider,
  AiProviderUnavailableError,
  resolveServerAiProvider,
} from '../providers/aiProvider.js';
import {
  evaluateOutboundCallPolicy,
  evaluateOutboundWhatsappPolicy,
  isWithinServiceHours,
} from './communicationPolicy.js';
import {
  CommunicationStore,
  sharedCommunicationStore,
  todayDateKey,
} from './communicationStore.js';
import {
  buildConversationalGatherTwiml,
  buildRealtimeStreamTwiml,
  createTwilioOutboundCall,
  getTwilioAuthToken,
  getTwilioIntegrationStatus,
  getTwilioServerCredentials,
  sendTwilioWhatsAppMessage,
  TwilioSendResult,
} from './twilioClient.js';
import {
  CommunicationLoopGuard,
  detectHumanHandoffTrigger,
  isOptOutMessage,
  isValidE164,
  normalizePhoneE164,
  verifyTwilioSignature,
} from './twilioSecurity.js';

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function mapCommLangToAiLang(lang: CommLanguage): 'pt-PT' | 'pt-BR' | 'en-US' | 'en-GB' {
  if (lang === 'pt-AO' || lang === 'pt-PT') return 'pt-PT';
  return lang;
}

export interface TwilioDispatcher {
  sendWhatsApp: typeof sendTwilioWhatsAppMessage;
  createCall: typeof createTwilioOutboundCall;
}

const defaultTwilioDispatcher: TwilioDispatcher = {
  sendWhatsApp: sendTwilioWhatsAppMessage,
  createCall: createTwilioOutboundCall,
};

export interface ScopedCrmClientMatch {
  lead: IsolatedLeadRecord;
  matchedContactName: string;
  phoneE164: string;
}

export class AiCommunicationEngine {
  readonly store: CommunicationStore;
  private readonly repo: AiPersistenceRepository;
  private readonly loopGuard: CommunicationLoopGuard;
  private readonly dispatcher: TwilioDispatcher;
  private readonly overrideProvider?: AiModelProvider;
  private scopedLeads = new Map<string, IsolatedLeadRecord[]>();

  constructor(options?: {
    store?: CommunicationStore;
    repo?: AiPersistenceRepository;
    loopGuard?: CommunicationLoopGuard;
    dispatcher?: TwilioDispatcher;
    provider?: AiModelProvider;
  }) {
    this.store = options?.store || sharedCommunicationStore;
    this.repo = options?.repo || sharedLiveWorkspaceRepo;
    this.loopGuard = options?.loopGuard || new CommunicationLoopGuard(5, 120_000);
    this.dispatcher = options?.dispatcher || defaultTwilioDispatcher;
    this.overrideProvider = options?.provider;
  }

  private scopeLeadsKey(organizationId: string, productScope: ProductScope): string {
    return `${organizationId}::${productScope}`;
  }

  syncScopedLeads(
    organizationId: string,
    productScope: ProductScope,
    leads: IsolatedLeadRecord[],
  ): void {
    const normalized = leads.map((l) => ({ ...l, organizationId }));
    this.scopedLeads.set(
      this.scopeLeadsKey(organizationId, productScope),
      normalized,
    );
  }

  async getScopedLeads(
    organizationId: string,
    productScope: ProductScope,
  ): Promise<IsolatedLeadRecord[]> {
    const explicit = this.scopedLeads.get(
      this.scopeLeadsKey(organizationId, productScope),
    );
    if (explicit) return explicit;
    if (productScope === 'olhar-crm') {
      return this.repo.getLeadsForOrg(organizationId);
    }
    return [];
  }

  async findClientByPhone(
    organizationId: string,
    productScope: ProductScope,
    phoneRaw: string,
  ): Promise<ScopedCrmClientMatch | null> {
    const target = normalizePhoneE164(phoneRaw);
    if (!target) return null;
    const leads = await this.getScopedLeads(organizationId, productScope);

    for (const lead of leads) {
      if (normalizePhoneE164(lead.phone) === target) {
        return {
          lead,
          matchedContactName: lead.contact || lead.name,
          phoneE164: target,
        };
      }
      if (lead.contacts && lead.contacts.length > 0) {
        const sub = lead.contacts.find(
          (c) => normalizePhoneE164(c.phone) === target,
        );
        if (sub) {
          return {
            lead,
            matchedContactName: sub.name || lead.name,
            phoneE164: target,
          };
        }
      }
    }
    return null;
  }

  async lookupCrmContextForPhone(params: {
    organizationId: string;
    productScope: ProductScope;
    phoneRaw: string;
  }): Promise<{
    found: boolean;
    productScope: ProductScope;
    leadId?: string;
    clientName?: string;
    contactName?: string;
    stage?: string;
    product?: string;
    estimatedValue?: number;
    generalNotes?: string;
    nextAction?: string;
    recentEvents: string[];
  }> {
    const match = await this.findClientByPhone(
      params.organizationId,
      params.productScope,
      params.phoneRaw,
    );
    if (!match) {
      return {
        found: false,
        productScope: params.productScope,
        recentEvents: [],
      };
    }

    const { lead, matchedContactName } = match;
    return {
      found: true,
      productScope: params.productScope,
      leadId: lead.id,
      clientName: lead.name,
      contactName: matchedContactName,
      stage: lead.stage,
      product: lead.product,
      estimatedValue: lead.estimatedValue,
      generalNotes: lead.generalNotes,
      nextAction: lead.nextActionLabel
        ? `${lead.nextActionLabel}${
            lead.nextActionAt
              ? ` (${new Date(lead.nextActionAt).toLocaleString('pt-PT')})`
              : ''
          }`
        : undefined,
      recentEvents: lead.events
        .slice(-5)
        .map(
          (e) =>
            `${new Date(e.t).toLocaleDateString('pt-PT')} [${e.type}/${e.res}]: ${e.note || 'sem nota'}`,
        ),
    };
  }

  private resolveInboundRouting(params: {
    channelType: CommChannelType;
    toPhoneRaw?: string;
    organizationId?: string;
    productScope?: ProductScope;
  }): {
    organizationId: string;
    productScope: ProductScope;
    agentConfig: AgentCommunicationConfig;
  } {
    const channel = params.toPhoneRaw
      ? this.store.findChannelByPhone(params.channelType, params.toPhoneRaw)
      : null;

    const organizationId =
      channel?.organizationId || params.organizationId || 'user-local-owner';
    const productScope: ProductScope =
      channel?.productScope || params.productScope || 'olhar-crm';

    const configs = this.store.getAgentConfigs(organizationId, productScope);
    const toE164 = params.toPhoneRaw ? normalizePhoneE164(params.toPhoneRaw) : '';

    const canAccept = (c: AgentCommunicationConfig) =>
      params.channelType === 'whatsapp' ? c.canReceiveMessages : c.canReceiveCalls;

    let selected =
      (toE164 &&
        configs.find(
          (c) =>
            normalizePhoneE164(c.assignedPhoneNumber) === toE164 && canAccept(c),
        )) ||
      configs.find((c) => c.agentId === 'olhar-support' && canAccept(c)) ||
      configs.find((c) => c.agentId === 'olhar-sales' && canAccept(c)) ||
      configs.find((c) => canAccept(c)) ||
      this.store.getAgentConfig(organizationId, productScope, 'olhar-support');

    return { organizationId, productScope, agentConfig: selected };
  }

  private appendAudit(entry: Omit<CommunicationAuditLog, 'id' | 'createdAt'>): CommunicationAuditLog {
    return this.store.appendAuditLog({
      ...entry,
      id: uid('caud'),
      createdAt: Date.now(),
    });
  }

  private async generateAiChannelReply(params: {
    organizationId: string;
    productScope: ProductScope;
    agentConfig: AgentCommunicationConfig;
    channelType: CommChannelType;
    clientPhoneE164: string;
    clientName: string;
    userPrompt: string;
    conversationHistory: { role: 'user' | 'assistant'; content: string }[];
  }): Promise<{
    replyText: string;
    providerOrigin: string;
    model: string;
    tokensIn: number;
    tokensOut: number;
    estimatedCostUsd: number;
  }> {
    const crmContext = await this.lookupCrmContextForPhone({
      organizationId: params.organizationId,
      productScope: params.productScope,
      phoneRaw: params.clientPhoneE164,
    });

    const agentDef = getAgentById(params.agentConfig.agentId);
    const langDesc =
      params.agentConfig.language === 'pt-AO'
        ? 'Português de Angola (pt-AO), claro, cordial e profissional'
        : params.agentConfig.language === 'pt-BR'
          ? 'Português do Brasil (pt-BR)'
          : params.agentConfig.language === 'en-GB'
            ? 'British English (en-GB)'
            : params.agentConfig.language === 'en-US'
              ? 'American English (en-US)'
              : 'Português (pt-PT)';

    const crmText = crmContext.found
      ? [
          `Cliente identificado no CRM (${params.productScope}):`,
          `- Nome da empresa/lead: ${crmContext.clientName}`,
          `- Contacto: ${crmContext.contactName}`,
          `- Etapa: ${crmContext.stage} | Produto/Serviço: ${crmContext.product}`,
          crmContext.estimatedValue !== undefined
            ? `- Valor estimado: ${crmContext.estimatedValue}`
            : '',
          crmContext.nextAction ? `- Próxima ação: ${crmContext.nextAction}` : '',
          crmContext.generalNotes ? `- Notas: ${crmContext.generalNotes}` : '',
          crmContext.recentEvents.length > 0
            ? `- Últimas interações: ${crmContext.recentEvents.join(' ; ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : `Contacto (${params.clientPhoneE164}, "${params.clientName}") ainda não cadastrado no funil CRM de ${params.productScope}.`;

    const channelRules =
      params.channelType === 'voice'
        ? 'Canal: Chamada Telefónica em tempo real. Responde em 1 a 3 frases curtas, naturais e diretas para fala humana (sem markdown, listas ou asteriscos).'
        : 'Canal: WhatsApp Business. Responde de forma objetiva, clara e útil em 1 a 4 frases. Nunca inventes preços, prazos ou dados inexistentes no CRM.';

    const systemPrompt = [
      `És ${agentDef?.name || params.agentConfig.agentId} do departamento "${params.agentConfig.department}" (${params.productScope}).`,
      `Personalidade: ${params.agentConfig.personality}`,
      `Idioma obrigatório: ${langDesc}.`,
      channelRules,
    ].join('\n');

    let provider: AiModelProvider;
    try {
      provider = resolveServerAiProvider(this.overrideProvider);
    } catch (err) {
      const msg =
        err instanceof AiProviderUnavailableError
          ? err.message
          : 'Motor de IA indisponível no servidor.';
      return {
        replyText:
          params.agentConfig.language.startsWith('en')
            ? `Thank you for your message, ${params.clientName}. A specialist from our team will follow up shortly.`
            : `Obrigado pelo seu contacto, ${params.clientName}. A nossa equipa já registou o seu pedido e dará seguimento em breve.`,
        providerOrigin: 'fallback-no-key',
        model: 'none',
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostUsd: 0,
      };
      void msg;
    }

    const out = await provider.generate({
      agentId: params.agentConfig.agentId,
      agentName: agentDef?.name || params.agentConfig.agentId,
      model: agentDef?.defaultModel || 'gpt-4o-mini',
      systemPrompt,
      userMessage: params.userPrompt,
      contextSummary: crmText,
      conversationHistory: params.conversationHistory,
      maxTokens: 450,
      timeoutMs: 18_000,
      deterministicBuilder: () => {
        if (params.agentConfig.language.startsWith('en')) {
          return crmContext.found
            ? `Hello ${crmContext.contactName || params.clientName}, thank you for contacting ${params.productScope}. Regarding ${crmContext.product} (${crmContext.stage}), how can I assist you today?`
            : `Hello ${params.clientName}, thank you for reaching out to ${params.productScope}. How can we help your company today?`;
        }
        return crmContext.found
          ? `Olá ${crmContext.contactName || params.clientName}, obrigado pelo contacto. Sobre ${crmContext.product} (etapa ${crmContext.stage}), como posso ajudar neste momento?`
          : `Olá ${params.clientName}, obrigado pelo seu contacto. Como podemos ajudar a sua empresa hoje?`;
      },
    });

    this.store.recordUsage({
      id: uid('use'),
      organizationId: params.organizationId,
      productScope: params.productScope,
      usageDate: todayDateKey(),
      agentId: params.agentConfig.agentId,
      channelType: 'ai_text',
      unitsCount: 1,
      durationSeconds: 0,
      tokensIn: out.tokensIn,
      tokensOut: out.tokensOut,
      estimatedCostUsd: out.estimatedCostUsd,
      createdAt: Date.now(),
    });

    return {
      replyText: out.content,
      providerOrigin: out.providerOrigin,
      model: out.model,
      tokensIn: out.tokensIn,
      tokensOut: out.tokensOut,
      estimatedCostUsd: out.estimatedCostUsd,
    };
  }

  private renderTemplate(
    tpl: CommunicationTemplate,
    vars: Record<string, string>,
  ): string {
    let text = tpl.bodyTemplate;
    for (const [k, v] of Object.entries(vars)) {
      text = text.replace(new RegExp(`{{\\s*${k}\\s*}}`, 'g'), v);
    }
    return text;
  }

  async handleInboundWhatsappWebhook(params: {
    body: Record<string, string | undefined>;
    fullUrl: string;
    signatureHeader?: string;
    organizationId?: string;
    productScope?: ProductScope;
    enforceSignature?: boolean;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    deduplicated?: boolean;
    optedOut?: boolean;
    conversation?: CommunicationConversation;
    inboundMessage?: CommunicationMessage;
    outboundMessage?: CommunicationMessage;
    handoff?: CommunicationHandoff;
    crmMatch?: ScopedCrmClientMatch | null;
  }> {
    const authToken = getTwilioAuthToken();
    const shouldVerifySig = Boolean(authToken || params.enforceSignature);
    if (shouldVerifySig) {
      const valid = verifyTwilioSignature({
        authToken,
        signatureHeader: params.signatureHeader,
        fullUrl: params.fullUrl,
        bodyParams: params.body,
      });
      if (!valid) {
        this.appendAudit({
          organizationId: params.organizationId || 'security',
          productScope: params.productScope || 'olhar-crm',
          actorType: 'webhook',
          actorId: 'twilio-whatsapp',
          action: 'whatsapp.webhook.signature',
          channelType: 'whatsapp',
          decision: 'denied',
          reason: 'Assinatura X-Twilio-Signature ausente ou inválida.',
          resourceType: 'communication_webhook',
        });
        return {
          ok: false,
          status: 403,
          error: 'Assinatura Twilio X-Twilio-Signature inválida.',
        };
      }
    }

    const messageSid = (params.body.MessageSid || params.body.SmsMessageSid || uid('wamid')).trim();
    const fromE164 = normalizePhoneE164(params.body.From || '');
    const toRaw = params.body.To || '';
    const messageBody = (params.body.Body || '').trim();
    const profileName = (params.body.ProfileName || '').trim();
    const mediaUrl = params.body.MediaUrl0?.trim();
    const mediaType = params.body.MediaContentType0?.trim();

    if (!isValidE164(fromE164)) {
      return {
        ok: false,
        status: 400,
        error: 'Número de origem WhatsApp inválido no webhook.',
      };
    }

    const routing = this.resolveInboundRouting({
      channelType: 'whatsapp',
      toPhoneRaw: toRaw,
      organizationId: params.organizationId,
      productScope: params.productScope,
    });
    const { organizationId, productScope, agentConfig } = routing;

    // Idempotência para retries de webhook Twilio
    const existingInbound = this.store.findMessageByExternalId(
      organizationId,
      productScope,
      messageSid,
    );
    if (existingInbound) {
      const existingConv = this.store.getConversationById(
        organizationId,
        productScope,
        existingInbound.conversationId,
      );
      return {
        ok: true,
        status: 200,
        deduplicated: true,
        conversation: existingConv || undefined,
        inboundMessage: existingInbound,
      };
    }

    const now = Date.now();
    const crmMatch = await this.findClientByPhone(
      organizationId,
      productScope,
      fromE164,
    );
    const contactName =
      crmMatch?.matchedContactName ||
      crmMatch?.lead.name ||
      profileName ||
      fromE164;

    // Atualiza consentimento & abre janela de 24h do WhatsApp Business
    const prevConsent = this.store.getConsentByPhone(
      organizationId,
      productScope,
      fromE164,
    );
    const optedOutNow = isOptOutMessage(messageBody);
    const updatedConsent: CommunicationConsent = this.store.upsertConsent({
      id: prevConsent?.id || uid('cns'),
      organizationId,
      productScope,
      leadId: crmMatch?.lead.id || prevConsent?.leadId || null,
      phoneE164: fromE164,
      allowWhatsapp: optedOutNow ? false : true,
      allowCalls: optedOutNow ? false : (prevConsent?.allowCalls ?? false),
      allowAutonomousOutreach: optedOutNow
        ? false
        : (prevConsent?.allowAutonomousOutreach ?? false),
      optedOut: optedOutNow ? true : (prevConsent?.optedOut ?? false),
      optOutReason: optedOutNow
        ? 'Opt-out explícito via mensagem WhatsApp'
        : prevConsent?.optOutReason,
      consentSource: prevConsent?.consentSource || 'whatsapp_inbound',
      lastInboundWhatsappAt: now,
      whatsappWindowExpiresAt: now + 24 * 3600 * 1000,
      createdAt: prevConsent?.createdAt || now,
      updatedAt: now,
    });

    // Obter ou criar conversa
    let conv = this.store.findConversationByPhone(
      organizationId,
      productScope,
      'whatsapp',
      fromE164,
    );
    if (!conv) {
      conv = {
        id: uid('convw'),
        organizationId,
        productScope,
        channelType: 'whatsapp',
        leadId: crmMatch?.lead.id || null,
        contactName,
        contactPhoneE164: fromE164,
        status: 'open',
        assignedType: agentConfig.canReceiveMessages ? 'ai_agent' : 'unassigned',
        assignedAgentId: agentConfig.canReceiveMessages ? agentConfig.agentId : null,
        operationMode: 'manual',
        unreadCount: 1,
        lastMessagePreview: messageBody.slice(0, 140),
        lastInboundAt: now,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
    } else {
      conv = {
        ...conv,
        leadId: conv.leadId || crmMatch?.lead.id || null,
        contactName: crmMatch?.matchedContactName || conv.contactName,
        unreadCount: conv.unreadCount + 1,
        lastMessagePreview: messageBody.slice(0, 140),
        lastInboundAt: now,
        lastMessageAt: now,
        updatedAt: now,
      };
    }
    this.store.saveConversation(conv);

    const inboundMessage: CommunicationMessage = this.store.saveMessage({
      id: uid('wmsg'),
      organizationId,
      productScope,
      conversationId: conv.id,
      channelType: 'whatsapp',
      direction: 'inbound',
      senderType: 'client',
      senderId: crmMatch?.lead.id || fromE164,
      body: messageBody || (mediaUrl ? '[Anexo recebido]' : ''),
      mediaUrl,
      mediaType,
      externalMessageId: messageSid,
      deliveryStatus: 'received',
      approvalStatus: 'not_required',
      estimatedCostUsd: 0.005,
      createdAt: now,
    });

    this.store.recordUsage({
      id: uid('use'),
      organizationId,
      productScope,
      usageDate: todayDateKey(now),
      agentId: conv.assignedAgentId || null,
      channelType: 'whatsapp',
      unitsCount: 1,
      durationSeconds: 0,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostUsd: 0.005,
      referenceId: inboundMessage.id,
      createdAt: now,
    });

    if (optedOutNow) {
      conv = this.store.saveConversation({
        ...conv,
        status: 'completed',
        updatedAt: Date.now(),
      });
      this.appendAudit({
        organizationId,
        productScope,
        actorType: 'webhook',
        actorId: fromE164,
        action: 'whatsapp.consent.opt_out',
        channelType: 'whatsapp',
        decision: 'allowed',
        reason: 'Contacto efetuou opt-out automático.',
        resourceType: 'communication_consent',
        resourceId: updatedConsent.id,
      });
      return {
        ok: true,
        status: 200,
        optedOut: true,
        conversation: conv,
        inboundMessage,
        crmMatch,
      };
    }

    // Verificar transferência automática para humano
    const handoffCheck = detectHumanHandoffTrigger(messageBody);
    if (handoffCheck.triggered || conv.assignedType === 'human_staff') {
      const handoff = await this.createHumanHandoff({
        organizationId,
        productScope,
        conversationId: conv.id,
        fromAgentId: conv.assignedAgentId || agentConfig.agentId,
        triggerReason:
          handoffCheck.reason || 'Conversa já atribuída a atendente humano.',
      });
      return {
        ok: true,
        status: 200,
        conversation: this.store.getConversationById(
          organizationId,
          productScope,
          conv.id,
        ) || conv,
        inboundMessage,
        handoff,
        crmMatch,
      };
    }

    // Se agente não pode receber mensagens automaticamente
    if (!agentConfig.canReceiveMessages) {
      conv = this.store.saveConversation({
        ...conv,
        status: 'pending',
        assignedType: 'unassigned',
        updatedAt: Date.now(),
      });
      this.appendAudit({
        organizationId,
        productScope,
        actorType: 'ai_agent',
        actorId: agentConfig.agentId,
        agentId: agentConfig.agentId,
        action: 'whatsapp.inbound.receive',
        channelType: 'whatsapp',
        decision: 'denied',
        reason: 'Agente não possui permissão canReceiveMessages ativa.',
        resourceType: 'communication_conversation',
        resourceId: conv.id,
      });
      return {
        ok: true,
        status: 200,
        conversation: conv,
        inboundMessage,
        crmMatch,
      };
    }

    // Proteção anti-loop de resposta automática
    if (!this.loopGuard.canReply(`${organizationId}:${productScope}:${fromE164}`)) {
      const handoff = await this.createHumanHandoff({
        organizationId,
        productScope,
        conversationId: conv.id,
        fromAgentId: agentConfig.agentId,
        triggerReason:
          'Proteção anti-loop ativada: volume elevado de respostas automáticas seguidas.',
      });
      return {
        ok: true,
        status: 200,
        conversation: this.store.getConversationById(
          organizationId,
          productScope,
          conv.id,
        ) || conv,
        inboundMessage,
        handoff,
        crmMatch,
      };
    }

    // Gerar resposta inteligente com contexto do CRM
    const recentMsgs = this.store
      .listMessages(organizationId, productScope, conv.id)
      .slice(-8)
      .map((m) => ({
        role: (m.direction === 'inbound' ? 'user' : 'assistant') as
          | 'user'
          | 'assistant',
        content: m.body,
      }));

    const aiReply = await this.generateAiChannelReply({
      organizationId,
      productScope,
      agentConfig,
      channelType: 'whatsapp',
      clientPhoneE164: fromE164,
      clientName: contactName,
      userPrompt: messageBody,
      conversationHistory: recentMsgs,
    });

    const stats = this.store.getDailyStats(
      organizationId,
      productScope,
      agentConfig.agentId,
      now,
    );
    const budget = this.store.getBudgetPolicy(organizationId, productScope);

    const policy = evaluateOutboundWhatsappPolicy({
      agentConfig,
      operationMode: 'manual',
      targetPhoneRaw: fromE164,
      consent: updatedConsent,
      isInitiatingNewConversation: false,
      agentMessagesToday: stats.agentMessagesToday,
      orgMessagesToday: stats.orgMessagesToday,
      orgCostTodayUsd: stats.orgCostTodayUsd,
      budgetPolicy: budget,
      now,
    });

    if (policy.requiresApproval) {
      const pendingMsg = this.store.saveMessage({
        id: uid('wmsg'),
        organizationId,
        productScope,
        conversationId: conv.id,
        channelType: 'whatsapp',
        direction: 'outbound',
        senderType: 'ai_agent',
        senderId: agentConfig.agentId,
        body: aiReply.replyText,
        deliveryStatus: 'queued',
        approvalStatus: 'pending_approval',
        estimatedCostUsd: 0,
        metadata: {
          aiModel: aiReply.model,
          providerOrigin: aiReply.providerOrigin,
        },
        createdAt: Date.now(),
      });
      conv = this.store.saveConversation({
        ...conv,
        status: 'pending',
        lastMessagePreview: `[Aguarda aprovação] ${aiReply.replyText.slice(0, 100)}`,
        lastMessageAt: Date.now(),
        updatedAt: Date.now(),
      });
      this.appendAudit({
        organizationId,
        productScope,
        actorType: 'ai_agent',
        actorId: agentConfig.agentId,
        agentId: agentConfig.agentId,
        action: 'whatsapp.reply.prepare',
        channelType: 'whatsapp',
        decision: 'approval_required',
        reason: policy.reason,
        resourceType: 'communication_message',
        resourceId: pendingMsg.id,
      });
      return {
        ok: true,
        status: 200,
        conversation: conv,
        inboundMessage,
        outboundMessage: pendingMsg,
        crmMatch,
      };
    }

    if (!policy.allowed) {
      this.appendAudit({
        organizationId,
        productScope,
        actorType: 'ai_agent',
        actorId: agentConfig.agentId,
        agentId: agentConfig.agentId,
        action: 'whatsapp.reply.send',
        channelType: 'whatsapp',
        decision: 'denied',
        reason: policy.reason,
        resourceType: 'communication_conversation',
        resourceId: conv.id,
      });
      return {
        ok: true,
        status: 200,
        conversation: conv,
        inboundMessage,
        crmMatch,
      };
    }

    const sendRes = await this.dispatcher.sendWhatsApp({
      toPhoneE164: fromE164,
      fromWhatsappNumber: agentConfig.assignedPhoneNumber || undefined,
      body: aiReply.replyText,
    });

    const outboundMessage = this.store.saveMessage({
      id: uid('wmsg'),
      organizationId,
      productScope,
      conversationId: conv.id,
      channelType: 'whatsapp',
      direction: 'outbound',
      senderType: 'ai_agent',
      senderId: agentConfig.agentId,
      body: aiReply.replyText,
      externalMessageId: sendRes.externalSid,
      deliveryStatus: sendRes.sent ? 'sent' : 'failed',
      approvalStatus: 'not_required',
      estimatedCostUsd: sendRes.estimatedCostUsd,
      metadata: {
        aiModel: aiReply.model,
        providerOrigin: aiReply.providerOrigin,
        twilioError: sendRes.error,
        notConfigured: sendRes.notConfigured,
      },
      createdAt: Date.now(),
    });

    if (sendRes.sent) {
      this.store.recordUsage({
        id: uid('use'),
        organizationId,
        productScope,
        usageDate: todayDateKey(),
        agentId: agentConfig.agentId,
        channelType: 'whatsapp',
        unitsCount: 1,
        durationSeconds: 0,
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostUsd: sendRes.estimatedCostUsd,
        referenceId: outboundMessage.id,
        createdAt: Date.now(),
      });
    }

    conv = this.store.saveConversation({
      ...conv,
      status: 'open',
      unreadCount: 0,
      lastMessagePreview: aiReply.replyText.slice(0, 140),
      lastMessageAt: Date.now(),
      updatedAt: Date.now(),
    });

    this.appendAudit({
      organizationId,
      productScope,
      actorType: 'ai_agent',
      actorId: agentConfig.agentId,
      agentId: agentConfig.agentId,
      action: 'whatsapp.reply.send',
      channelType: 'whatsapp',
      decision: sendRes.sent ? 'allowed' : 'error',
      reason: sendRes.sent ? 'Resposta automática enviada via Twilio.' : sendRes.error,
      resourceType: 'communication_message',
      resourceId: outboundMessage.id,
    });

    return {
      ok: true,
      status: 200,
      conversation: conv,
      inboundMessage,
      outboundMessage,
      crmMatch,
    };
  }

  async sendManualWhatsappMessage(params: {
    organizationId: string;
    productScope: ProductScope;
    userId: string;
    agentId: AgentId;
    toPhoneRaw: string;
    body?: string;
    templateId?: string;
    templateVariables?: Record<string, string>;
    conversationId?: string;
    leadId?: string | null;
    contactName?: string;
    senderType?: 'ai_agent' | 'human_staff';
    alreadyApproved?: boolean;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    code?: string;
    requiresApproval?: boolean;
    message?: CommunicationMessage;
    conversation?: CommunicationConversation;
    twilioResult?: TwilioSendResult;
  }> {
    const phoneE164 = normalizePhoneE164(params.toPhoneRaw);
    const agentConfig = this.store.getAgentConfig(
      params.organizationId,
      params.productScope,
      params.agentId,
    );
    const consent = this.store.getConsentByPhone(
      params.organizationId,
      params.productScope,
      phoneE164,
    );

    const existingConv = params.conversationId
      ? this.store.getConversationById(
          params.organizationId,
          params.productScope,
          params.conversationId,
        )
      : this.store.findConversationByPhone(
          params.organizationId,
          params.productScope,
          'whatsapp',
          phoneE164,
        );

    const template = params.templateId
      ? this.store
          .listTemplates(params.organizationId, params.productScope)
          .find((t) => t.id === params.templateId) || null
      : null;

    const now = Date.now();
    const stats = this.store.getDailyStats(
      params.organizationId,
      params.productScope,
      params.agentId,
      now,
    );
    const budget = this.store.getBudgetPolicy(
      params.organizationId,
      params.productScope,
    );

    const decision = evaluateOutboundWhatsappPolicy({
      agentConfig,
      operationMode: 'manual',
      targetPhoneRaw: phoneE164,
      consent,
      isInitiatingNewConversation: !existingConv,
      template,
      agentMessagesToday: stats.agentMessagesToday,
      orgMessagesToday: stats.orgMessagesToday,
      orgCostTodayUsd: stats.orgCostTodayUsd,
      budgetPolicy: budget,
      alreadyApproved: params.alreadyApproved,
      now,
    });

    if (!decision.allowed && !decision.requiresApproval) {
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: params.senderType === 'human_staff' ? 'user' : 'ai_agent',
        actorId: params.senderType === 'human_staff' ? params.userId : params.agentId,
        agentId: params.agentId,
        action: 'whatsapp.manual.send',
        channelType: 'whatsapp',
        decision: 'denied',
        reason: decision.reason,
        resourceType: 'communication_message',
      });
      return {
        ok: false,
        status: 403,
        error: decision.reason,
        code: decision.code,
      };
    }

    const crmMatch = await this.findClientByPhone(
      params.organizationId,
      params.productScope,
      phoneE164,
    );
    const resolvedName =
      params.contactName ||
      crmMatch?.matchedContactName ||
      crmMatch?.lead.name ||
      phoneE164;

    const finalBody = template
      ? this.renderTemplate(template, {
          nome: resolvedName,
          empresa: crmMatch?.lead.name || resolvedName,
          ...(params.templateVariables || {}),
        })
      : (params.body || '').trim();

    if (!finalBody) {
      return {
        ok: false,
        status: 400,
        error: 'Escreva uma mensagem ou selecione um template WhatsApp.',
      };
    }

    let conv = existingConv;
    if (!conv) {
      conv = {
        id: uid('convw'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        channelType: 'whatsapp',
        leadId: params.leadId ?? crmMatch?.lead.id ?? null,
        contactName: resolvedName,
        contactPhoneE164: phoneE164,
        status: 'open',
        assignedType:
          params.senderType === 'human_staff' ? 'human_staff' : 'ai_agent',
        assignedAgentId:
          params.senderType === 'human_staff' ? null : params.agentId,
        assignedUserId:
          params.senderType === 'human_staff' ? params.userId : null,
        operationMode: 'manual',
        unreadCount: 0,
        lastMessagePreview: finalBody.slice(0, 140),
        lastInboundAt: null,
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      };
    }
    this.store.saveConversation(conv);

    if (decision.requiresApproval) {
      const queuedMsg = this.store.saveMessage({
        id: uid('wmsg'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        conversationId: conv.id,
        channelType: 'whatsapp',
        direction: 'outbound',
        senderType: params.senderType || 'ai_agent',
        senderId:
          params.senderType === 'human_staff' ? params.userId : params.agentId,
        body: finalBody,
        templateId: template?.id,
        deliveryStatus: 'queued',
        approvalStatus: 'pending_approval',
        estimatedCostUsd: 0,
        createdAt: now,
      });
      conv = this.store.saveConversation({
        ...conv,
        status: 'pending',
        lastMessagePreview: `[Aprovações] ${finalBody.slice(0, 100)}`,
        lastMessageAt: now,
        updatedAt: now,
      });
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: 'user',
        actorId: params.userId,
        agentId: params.agentId,
        action: 'whatsapp.manual.queue_approval',
        channelType: 'whatsapp',
        decision: 'approval_required',
        reason: decision.reason,
        resourceType: 'communication_message',
        resourceId: queuedMsg.id,
      });
      return {
        ok: true,
        status: 202,
        requiresApproval: true,
        message: queuedMsg,
        conversation: conv,
      };
    }

    const twilioResult = await this.dispatcher.sendWhatsApp({
      toPhoneE164: phoneE164,
      fromWhatsappNumber: agentConfig.assignedPhoneNumber || undefined,
      body: finalBody,
      contentSid: template?.twilioContentSid,
      contentVariables: params.templateVariables,
    });

    const msg = this.store.saveMessage({
      id: uid('wmsg'),
      organizationId: params.organizationId,
      productScope: params.productScope,
      conversationId: conv.id,
      channelType: 'whatsapp',
      direction: 'outbound',
      senderType: params.senderType || 'ai_agent',
      senderId:
        params.senderType === 'human_staff' ? params.userId : params.agentId,
      body: finalBody,
      templateId: template?.id,
      externalMessageId: twilioResult.externalSid,
      deliveryStatus: twilioResult.sent ? 'sent' : 'failed',
      approvalStatus: params.alreadyApproved ? 'approved' : 'not_required',
      estimatedCostUsd: twilioResult.estimatedCostUsd,
      metadata: twilioResult.sent
        ? undefined
        : {
            twilioError: twilioResult.error,
            notConfigured: twilioResult.notConfigured,
          },
      createdAt: now,
    });

    if (twilioResult.sent) {
      this.store.recordUsage({
        id: uid('use'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        usageDate: todayDateKey(now),
        agentId: params.agentId,
        channelType: 'whatsapp',
        unitsCount: 1,
        durationSeconds: 0,
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostUsd: twilioResult.estimatedCostUsd,
        referenceId: msg.id,
        createdAt: now,
      });
    }

    conv = this.store.saveConversation({
      ...conv,
      status: 'open',
      lastMessagePreview: finalBody.slice(0, 140),
      lastMessageAt: now,
      updatedAt: now,
    });

    this.appendAudit({
      organizationId: params.organizationId,
      productScope: params.productScope,
      actorType: params.senderType === 'human_staff' ? 'user' : 'ai_agent',
      actorId: params.senderType === 'human_staff' ? params.userId : params.agentId,
      agentId: params.agentId,
      action: 'whatsapp.manual.send',
      channelType: 'whatsapp',
      decision: twilioResult.sent ? 'allowed' : 'error',
      reason: twilioResult.sent
        ? 'Mensagem WhatsApp enviada via Twilio.'
        : twilioResult.error,
      resourceType: 'communication_message',
      resourceId: msg.id,
    });

    return {
      ok: twilioResult.sent,
      status: twilioResult.sent ? 200 : twilioResult.notConfigured ? 501 : 502,
      error: twilioResult.error,
      code: twilioResult.notConfigured ? 'TWILIO_WHATSAPP_NOT_CONFIGURED' : undefined,
      message: msg,
      conversation: conv,
      twilioResult,
    };
  }

  async approveOrRejectPendingMessage(params: {
    organizationId: string;
    productScope: ProductScope;
    messageId: string;
    userId: string;
    approved: boolean;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    message?: CommunicationMessage;
  }> {
    const msg = this.store.getMessageById(
      params.organizationId,
      params.productScope,
      params.messageId,
    );
    if (!msg) {
      return { ok: false, status: 404, error: 'Mensagem não encontrada.' };
    }
    if (msg.approvalStatus !== 'pending_approval') {
      return {
        ok: false,
        status: 400,
        error: 'Esta mensagem não está pendente de aprovação.',
      };
    }

    if (!params.approved) {
      const rejected = this.store.saveMessage({
        ...msg,
        approvalStatus: 'rejected',
        deliveryStatus: 'blocked',
      });
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: 'user',
        actorId: params.userId,
        action: 'whatsapp.approval.reject',
        channelType: 'whatsapp',
        decision: 'denied',
        reason: 'Envio recusado manualmente pelo utilizador.',
        resourceType: 'communication_message',
        resourceId: msg.id,
      });
      return { ok: true, status: 200, message: rejected };
    }

    const conv = this.store.getConversationById(
      params.organizationId,
      params.productScope,
      msg.conversationId,
    );
    if (!conv) {
      return { ok: false, status: 404, error: 'Conversa não encontrada.' };
    }

    const agentId = (msg.senderId as AgentId) || 'olhar-support';
    const agentConfig = this.store.getAgentConfig(
      params.organizationId,
      params.productScope,
      agentId,
    );
    const consent = this.store.getConsentByPhone(
      params.organizationId,
      params.productScope,
      conv.contactPhoneE164,
    );
    const stats = this.store.getDailyStats(
      params.organizationId,
      params.productScope,
      agentId,
    );
    const budget = this.store.getBudgetPolicy(
      params.organizationId,
      params.productScope,
    );
    const template = msg.templateId
      ? this.store
          .listTemplates(params.organizationId, params.productScope)
          .find((t) => t.id === msg.templateId) || null
      : null;

    const decision = evaluateOutboundWhatsappPolicy({
      agentConfig,
      operationMode: 'manual',
      targetPhoneRaw: conv.contactPhoneE164,
      consent,
      isInitiatingNewConversation: false,
      template,
      agentMessagesToday: stats.agentMessagesToday,
      orgMessagesToday: stats.orgMessagesToday,
      orgCostTodayUsd: stats.orgCostTodayUsd,
      budgetPolicy: budget,
      alreadyApproved: true,
    });

    if (!decision.allowed) {
      return { ok: false, status: 403, error: decision.reason };
    }

    const sendRes = await this.dispatcher.sendWhatsApp({
      toPhoneE164: conv.contactPhoneE164,
      fromWhatsappNumber: agentConfig.assignedPhoneNumber || undefined,
      body: msg.body,
      contentSid: template?.twilioContentSid,
    });

    const updated = this.store.saveMessage({
      ...msg,
      approvalStatus: 'approved',
      externalMessageId: sendRes.externalSid,
      deliveryStatus: sendRes.sent ? 'sent' : 'failed',
      estimatedCostUsd: sendRes.estimatedCostUsd,
      metadata: {
        ...(msg.metadata || {}),
        approvedByUserId: params.userId,
        twilioError: sendRes.error,
        notConfigured: sendRes.notConfigured,
      },
    });

    if (sendRes.sent) {
      this.store.recordUsage({
        id: uid('use'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        usageDate: todayDateKey(),
        agentId,
        channelType: 'whatsapp',
        unitsCount: 1,
        durationSeconds: 0,
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostUsd: sendRes.estimatedCostUsd,
        referenceId: updated.id,
        createdAt: Date.now(),
      });
      this.store.saveConversation({
        ...conv,
        status: 'open',
        lastMessagePreview: updated.body.slice(0, 140),
        lastMessageAt: Date.now(),
        updatedAt: Date.now(),
      });
    }

    return {
      ok: sendRes.sent,
      status: sendRes.sent ? 200 : sendRes.notConfigured ? 501 : 502,
      error: sendRes.error,
      message: updated,
    };
  }

  async handleInboundVoiceWebhook(params: {
    body: Record<string, string | undefined>;
    fullUrl: string;
    publicBaseUrl?: string;
    signatureHeader?: string;
    organizationId?: string;
    productScope?: ProductScope;
    enforceSignature?: boolean;
  }): Promise<{
    ok: boolean;
    status: number;
    twiml: string;
    error?: string;
    call?: CommunicationCall;
  }> {
    const creds = getTwilioServerCredentials();
    const authToken = getTwilioAuthToken();
    if (authToken || params.enforceSignature) {
      const valid = verifyTwilioSignature({
        authToken,
        signatureHeader: params.signatureHeader,
        fullUrl: params.fullUrl,
        bodyParams: params.body,
      });
      if (!valid) {
        return {
          ok: false,
          status: 403,
          error: 'Assinatura Twilio X-Twilio-Signature inválida.',
          twiml:
            '<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="rejected" /></Response>',
        };
      }
    }

    const callSid = (params.body.CallSid || uid('CA')).trim();
    const fromE164 = normalizePhoneE164(params.body.From || '');
    const toE164 = normalizePhoneE164(params.body.To || '');

    const routing = this.resolveInboundRouting({
      channelType: 'voice',
      toPhoneRaw: toE164,
      organizationId: params.organizationId,
      productScope: params.productScope,
    });
    const { organizationId, productScope, agentConfig } = routing;

    const crmMatch = await this.findClientByPhone(
      organizationId,
      productScope,
      fromE164,
    );
    const callerName =
      crmMatch?.matchedContactName || crmMatch?.lead.name || fromE164 || 'cliente';

    const statusInfo = getTwilioIntegrationStatus();
    const baseUrl =
      params.publicBaseUrl ||
      creds?.webhookBaseUrl ||
      'http://localhost:3000';

    if (!agentConfig.canReceiveCalls) {
      const budget = this.store.getBudgetPolicy(organizationId, productScope);
      const declineMsg =
        agentConfig.language.startsWith('en')
          ? 'Our automated voice agent is currently offline. Transferring or ending call.'
          : 'O atendimento automático por voz está desativado neste momento.';
      const twiml = buildConversationalGatherTwiml({
        spokenReply: declineMsg,
        actionUrl: `${baseUrl}/api/communication/webhooks/twilio-voice-turn`,
        language: agentConfig.language,
        transferToPhoneE164: budget.humanTransferPhoneE164 || undefined,
        hangup: !budget.humanTransferPhoneE164,
      });
      this.appendAudit({
        organizationId,
        productScope,
        actorType: 'ai_agent',
        actorId: agentConfig.agentId,
        agentId: agentConfig.agentId,
        action: 'voice.inbound.receive',
        channelType: 'voice',
        decision: 'denied',
        reason: 'Agente não possui permissão canReceiveCalls ativa.',
        resourceType: 'communication_call',
      });
      return { ok: true, status: 200, twiml };
    }

    const now = Date.now();
    const conv = this.store.saveConversation({
      id: uid('convv'),
      organizationId,
      productScope,
      channelType: 'voice',
      leadId: crmMatch?.lead.id || null,
      contactName: callerName,
      contactPhoneE164: fromE164 || '+000000000',
      status: 'open',
      assignedType: 'ai_agent',
      assignedAgentId: agentConfig.agentId,
      operationMode: 'manual',
      unreadCount: 1,
      lastMessagePreview: `Chamada recebida de ${callerName}`,
      lastInboundAt: now,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const useRealtimeStream =
      statusInfo.openaiRealtimeConfigured &&
      /^https?:\/\//i.test(baseUrl) &&
      !baseUrl.includes('localhost');

    const call = this.store.saveCall({
      id: uid('call'),
      organizationId,
      productScope,
      conversationId: conv.id,
      leadId: crmMatch?.lead.id || null,
      agentId: agentConfig.agentId,
      direction: 'inbound',
      fromNumberE164: fromE164 || '+000000000',
      toNumberE164: toE164 || agentConfig.assignedPhoneNumber || '+000000000',
      externalCallSid: callSid,
      status: 'in_progress',
      language: agentConfig.language,
      voiceProvider: useRealtimeStream ? 'openai_realtime' : 'twilio_twiml',
      durationSeconds: 0,
      transcript: crmMatch
        ? `[Sistema] Chamada identificada: ${crmMatch.lead.name} (${crmMatch.lead.stage}, ${crmMatch.lead.product}).`
        : `[Sistema] Chamada recebida de ${fromE164 || 'desconhecido'}.`,
      estimatedCostUsd: 0,
      startedAt: now,
    });

    this.appendAudit({
      organizationId,
      productScope,
      actorType: 'webhook',
      actorId: fromE164 || 'twilio-voice',
      agentId: agentConfig.agentId,
      action: 'voice.inbound.answer',
      channelType: 'voice',
      decision: 'allowed',
      reason: `Chamada atendida por ${agentConfig.agentId} (${call.voiceProvider}).`,
      resourceType: 'communication_call',
      resourceId: call.id,
    });

    if (useRealtimeStream) {
      const streamWssUrl = `${baseUrl.replace(/^http/i, 'ws')}/api/communication/voice/stream`;
      const twiml = buildRealtimeStreamTwiml({
        streamWssUrl,
        callId: call.id,
        organizationId,
        productScope,
        agentId: agentConfig.agentId,
        language: agentConfig.language,
      });
      return { ok: true, status: 200, twiml, call };
    }

    const greeting =
      agentConfig.language.startsWith('en')
        ? crmMatch
          ? `Hello ${callerName}, welcome to ${productScope}. I can see your file for ${crmMatch.lead.product}. How can I help you today?`
          : `Hello ${callerName}, welcome to ${productScope}. How can I assist you today?`
        : crmMatch
          ? `Olá ${callerName}, bem-vindo ao atendimento de ${productScope}. Vejo aqui o vosso processo de ${crmMatch.lead.product}. Como posso ajudar hoje?`
          : `Olá ${callerName}, bem-vindo ao atendimento de ${productScope}. Em que posso ajudar hoje?`;

    this.store.saveCall({
      ...call,
      transcript: `${call.transcript}\nAgente: ${greeting}`,
    });

    const twiml = buildConversationalGatherTwiml({
      spokenReply: greeting,
      actionUrl: `${baseUrl}/api/communication/webhooks/twilio-voice-turn?callId=${encodeURIComponent(call.id)}`,
      language: agentConfig.language,
    });
    return { ok: true, status: 200, twiml, call };
  }

  async handleVoiceGatherTurn(params: {
    callId: string;
    speechResult: string;
    publicBaseUrl?: string;
    fullUrl?: string;
    signatureHeader?: string;
    bodyParams?: Record<string, string | undefined>;
    enforceSignature?: boolean;
  }): Promise<{ ok: boolean; status: number; error?: string; twiml: string; call?: CommunicationCall }> {
    const authToken = getTwilioAuthToken();
    const shouldVerifySig = Boolean(authToken || params.enforceSignature);
    if (shouldVerifySig) {
      const valid = verifyTwilioSignature({
        authToken,
        signatureHeader: params.signatureHeader,
        fullUrl: params.fullUrl || '',
        bodyParams: params.bodyParams || {},
      });
      if (!valid) {
        this.appendAudit({
          organizationId: 'security',
          productScope: 'olhar-crm',
          actorType: 'webhook',
          actorId: 'twilio-voice-turn',
          action: 'voice.turn.signature',
          channelType: 'voice',
          decision: 'denied',
          reason: 'Assinatura X-Twilio-Signature inválida no callback voice-turn.',
          resourceType: 'communication_webhook',
        });
        return {
          ok: false,
          status: 403,
          error: 'Assinatura Twilio X-Twilio-Signature inválida.',
          twiml:
            '<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="rejected" /></Response>',
        };
      }
    }

    const call = this.store.findCallByAnySid(params.callId);
    if (!call) {
      return {
        ok: false,
        status: 404,
        twiml:
          '<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sessão de chamada não encontrada.</Say><Hangup /></Response>',
      };
    }

    const speech = params.speechResult.trim();
    const agentConfig = this.store.getAgentConfig(
      call.organizationId,
      call.productScope,
      call.agentId || 'olhar-support',
    );
    const budget = this.store.getBudgetPolicy(
      call.organizationId,
      call.productScope,
    );
    const baseUrl =
      params.publicBaseUrl ||
      getTwilioServerCredentials()?.webhookBaseUrl ||
      'http://localhost:3000';

    const handoffCheck = detectHumanHandoffTrigger(speech);
    if (handoffCheck.triggered) {
      await this.transferCallToHuman({
        organizationId: call.organizationId,
        productScope: call.productScope,
        callId: call.id,
        reason: handoffCheck.reason,
      });
      const transferSay = agentConfig.language.startsWith('en')
        ? 'Understood. Transferring you to a human specialist right away.'
        : 'Compreendido. Vou transferir a chamada para um especialista humano neste momento.';
      const twiml = buildConversationalGatherTwiml({
        spokenReply: transferSay,
        actionUrl: `${baseUrl}/api/communication/webhooks/twilio-voice-turn`,
        language: agentConfig.language,
        transferToPhoneE164: budget.humanTransferPhoneE164 || undefined,
        hangup: !budget.humanTransferPhoneE164,
      });
      return {
        ok: true,
        status: 200,
        twiml,
        call: this.store.findCallByAnySid(call.id) || call,
      };
    }

    const aiReply = await this.generateAiChannelReply({
      organizationId: call.organizationId,
      productScope: call.productScope,
      agentConfig,
      channelType: 'voice',
      clientPhoneE164:
        call.direction === 'inbound' ? call.fromNumberE164 : call.toNumberE164,
      clientName: 'Cliente',
      userPrompt: speech || 'Olá?',
      conversationHistory: [],
    });

    const updatedCall = this.store.saveCall({
      ...call,
      transcript: `${call.transcript}\nCliente: ${speech}\nAgente: ${aiReply.replyText}`,
    });

    const twiml = buildConversationalGatherTwiml({
      spokenReply: aiReply.replyText,
      actionUrl: `${baseUrl}/api/communication/webhooks/twilio-voice-turn?callId=${encodeURIComponent(call.id)}`,
      language: agentConfig.language,
    });

    return { ok: true, status: 200, twiml, call: updatedCall };
  }

  async initiateOutboundCall(params: {
    organizationId: string;
    productScope: ProductScope;
    userId: string;
    agentId: AgentId;
    toPhoneRaw: string;
    objective?: string;
    leadId?: string | null;
    operationMode?: 'manual' | 'autonomous';
    alreadyApproved?: boolean;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    code?: string;
    requiresApproval?: boolean;
    call?: CommunicationCall;
  }> {
    const phoneE164 = normalizePhoneE164(params.toPhoneRaw);
    const agentConfig = this.store.getAgentConfig(
      params.organizationId,
      params.productScope,
      params.agentId,
    );
    const consent = this.store.getConsentByPhone(
      params.organizationId,
      params.productScope,
      phoneE164,
    );
    const now = Date.now();
    const stats = this.store.getDailyStats(
      params.organizationId,
      params.productScope,
      params.agentId,
      now,
    );
    const budget = this.store.getBudgetPolicy(
      params.organizationId,
      params.productScope,
    );

    const decision = evaluateOutboundCallPolicy({
      agentConfig,
      operationMode: params.operationMode || 'manual',
      targetPhoneRaw: phoneE164,
      consent,
      agentCallsToday: stats.agentCallsToday,
      orgCallsToday: stats.orgCallsToday,
      orgCostTodayUsd: stats.orgCostTodayUsd,
      budgetPolicy: budget,
      alreadyApproved: params.alreadyApproved,
      now,
    });

    if (!decision.allowed && !decision.requiresApproval) {
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: 'user',
        actorId: params.userId,
        agentId: params.agentId,
        action: 'voice.outbound.initiate',
        channelType: 'voice',
        decision: 'denied',
        reason: decision.reason,
        resourceType: 'communication_call',
      });
      return {
        ok: false,
        status: 403,
        error: decision.reason,
        code: decision.code,
      };
    }

    if (decision.requiresApproval) {
      const blockedOrQueued = this.store.saveCall({
        id: uid('call'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        leadId: params.leadId || null,
        agentId: params.agentId,
        direction: 'outbound',
        fromNumberE164: agentConfig.assignedPhoneNumber || '+000000000',
        toNumberE164: phoneE164,
        status: 'queued',
        language: agentConfig.language,
        voiceProvider: 'twilio_twiml',
        durationSeconds: 0,
        transcript: `[Aguarda aprovação humana] Objetivo: ${params.objective || 'Contacto comercial'}`,
        estimatedCostUsd: 0,
        startedAt: now,
      });
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: 'user',
        actorId: params.userId,
        agentId: params.agentId,
        action: 'voice.outbound.approval_required',
        channelType: 'voice',
        decision: 'approval_required',
        reason: decision.reason,
        resourceType: 'communication_call',
        resourceId: blockedOrQueued.id,
      });
      return {
        ok: false,
        status: 202,
        requiresApproval: true,
        error: decision.reason,
        code: decision.code,
        call: blockedOrQueued,
      };
    }

    const crmMatch = await this.findClientByPhone(
      params.organizationId,
      params.productScope,
      phoneE164,
    );
    const creds = getTwilioServerCredentials();
    const baseUrl = creds?.webhookBaseUrl || 'http://localhost:3000';
    const callId = uid('call');

    const twilioRes = await this.dispatcher.createCall({
      toPhoneE164: phoneE164,
      fromVoiceNumber: agentConfig.assignedPhoneNumber || undefined,
      twimlUrl: `${baseUrl}/api/communication/webhooks/twilio-voice?callId=${encodeURIComponent(callId)}&organizationId=${encodeURIComponent(params.organizationId)}&productScope=${encodeURIComponent(params.productScope)}`,
      statusCallbackUrl: `${baseUrl}/api/communication/webhooks/twilio-voice-status?callId=${encodeURIComponent(callId)}`,
    });

    const conv = this.store.saveConversation({
      id: uid('convv'),
      organizationId: params.organizationId,
      productScope: params.productScope,
      channelType: 'voice',
      leadId: params.leadId ?? crmMatch?.lead.id ?? null,
      contactName:
        crmMatch?.matchedContactName || crmMatch?.lead.name || phoneE164,
      contactPhoneE164: phoneE164,
      status: twilioRes.sent ? 'open' : 'pending',
      assignedType: 'ai_agent',
      assignedAgentId: params.agentId,
      operationMode: params.operationMode || 'manual',
      unreadCount: 0,
      lastMessagePreview: `Chamada efetuada: ${params.objective || 'Follow-up'}`,
      lastInboundAt: null,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const call = this.store.saveCall({
      id: callId,
      organizationId: params.organizationId,
      productScope: params.productScope,
      conversationId: conv.id,
      leadId: params.leadId ?? crmMatch?.lead.id ?? null,
      agentId: params.agentId,
      direction: 'outbound',
      fromNumberE164:
        agentConfig.assignedPhoneNumber || creds?.voiceNumber || '+000000000',
      toNumberE164: phoneE164,
      externalCallSid: twilioRes.externalSid,
      status: twilioRes.sent ? 'ringing' : 'failed',
      language: agentConfig.language,
      voiceProvider: getTwilioIntegrationStatus().openaiRealtimeConfigured
        ? 'openai_realtime'
        : 'twilio_twiml',
      durationSeconds: 0,
      transcript: `[Chamada de saída] Objetivo: ${params.objective || 'Contacto comercial'}${
        twilioRes.error ? `\n[Erro] ${twilioRes.error}` : ''
      }`,
      estimatedCostUsd: twilioRes.estimatedCostUsd,
      startedAt: now,
    });

    if (twilioRes.sent) {
      this.store.recordUsage({
        id: uid('use'),
        organizationId: params.organizationId,
        productScope: params.productScope,
        usageDate: todayDateKey(now),
        agentId: params.agentId,
        channelType: 'voice',
        unitsCount: 1,
        durationSeconds: 0,
        tokensIn: 0,
        tokensOut: 0,
        estimatedCostUsd: twilioRes.estimatedCostUsd,
        referenceId: call.id,
        createdAt: now,
      });
    }

    this.appendAudit({
      organizationId: params.organizationId,
      productScope: params.productScope,
      actorType: 'user',
      actorId: params.userId,
      agentId: params.agentId,
      action: 'voice.outbound.initiate',
      channelType: 'voice',
      decision: twilioRes.sent ? 'allowed' : 'error',
      reason: twilioRes.sent
        ? 'Chamada telefónica iniciada via Twilio Voice.'
        : twilioRes.error,
      resourceType: 'communication_call',
      resourceId: call.id,
    });

    return {
      ok: twilioRes.sent,
      status: twilioRes.sent ? 200 : twilioRes.notConfigured ? 501 : 502,
      error: twilioRes.error,
      code: twilioRes.notConfigured ? 'TWILIO_VOICE_NOT_CONFIGURED' : undefined,
      call,
    };
  }

  async handleVoiceStatusCallback(params: {
    callIdOrSid: string;
    callStatus: string;
    durationSeconds: number;
    transcriptAppend?: string;
    tokensUsed?: { in: number; out: number };
    fullUrl?: string;
    signatureHeader?: string;
    bodyParams?: Record<string, string | undefined>;
    enforceSignature?: boolean;
    internalTrusted?: boolean;
  }): Promise<{ ok: boolean; status?: number; error?: string; call?: CommunicationCall }> {
    const authToken = getTwilioAuthToken();
    const shouldVerifySig = !params.internalTrusted && Boolean(authToken || params.enforceSignature);
    if (shouldVerifySig) {
      const valid = verifyTwilioSignature({
        authToken,
        signatureHeader: params.signatureHeader,
        fullUrl: params.fullUrl || '',
        bodyParams: params.bodyParams || {},
      });
      if (!valid) {
        this.appendAudit({
          organizationId: 'security',
          productScope: 'olhar-crm',
          actorType: 'webhook',
          actorId: 'twilio-voice-status',
          action: 'voice.status.signature',
          channelType: 'voice',
          decision: 'denied',
          reason: 'Assinatura X-Twilio-Signature inválida no callback voice-status.',
          resourceType: 'communication_webhook',
        });
        return {
          ok: false,
          status: 403,
          error: 'Assinatura Twilio X-Twilio-Signature inválida.',
        };
      }
    }

    const call = this.store.findCallByAnySid(params.callIdOrSid);
    if (!call) return { ok: false, status: 404 };

    const mapStatus = (s: string): CommunicationCall['status'] => {
      const lower = s.toLowerCase();
      if (lower === 'completed') return 'completed';
      if (lower === 'in-progress' || lower === 'answered') return 'in_progress';
      if (lower === 'ringing') return 'ringing';
      if (lower === 'busy') return 'busy';
      if (lower === 'no-answer') return 'no_answer';
      if (lower === 'failed' || lower === 'canceled') return 'failed';
      return call.status;
    };

    const nextStatus =
      call.status === 'transferred' ? 'transferred' : mapStatus(params.callStatus);
    const secs = Math.max(call.durationSeconds, Math.round(params.durationSeconds || 0));
    const voiceMinutes = secs / 60;
    const carrierCostUsd = Number((voiceMinutes * 0.014).toFixed(6));
    const aiCostUsd =
      call.voiceProvider === 'openai_realtime'
        ? Number((voiceMinutes * 0.06).toFixed(6))
        : 0;
    const totalCostUsd = Number((carrierCostUsd + aiCostUsd).toFixed(6));

    const updated = this.store.saveCall({
      ...call,
      status: nextStatus,
      durationSeconds: secs,
      transcript: params.transcriptAppend
        ? `${call.transcript}\n${params.transcriptAppend}`.trim()
        : call.transcript,
      estimatedCostUsd: Number(
        Math.max(call.estimatedCostUsd, totalCostUsd).toFixed(6),
      ),
      endedAt:
        nextStatus === 'completed' ||
        nextStatus === 'transferred' ||
        nextStatus === 'failed' ||
        nextStatus === 'no_answer' ||
        nextStatus === 'busy'
          ? Date.now()
          : call.endedAt,
    });

    if (secs > 0 && nextStatus === 'completed') {
      this.store.recordUsage({
        id: uid('use'),
        organizationId: call.organizationId,
        productScope: call.productScope,
        usageDate: todayDateKey(),
        agentId: call.agentId || null,
        channelType:
          call.voiceProvider === 'openai_realtime' ? 'ai_realtime' : 'voice',
        unitsCount: 1,
        durationSeconds: secs,
        tokensIn: params.tokensUsed?.in || 0,
        tokensOut: params.tokensUsed?.out || 0,
        estimatedCostUsd: totalCostUsd,
        referenceId: call.id,
        createdAt: Date.now(),
      });
    }

    return { ok: true, call: updated };
  }

  async createHumanHandoff(params: {
    organizationId: string;
    productScope: ProductScope;
    conversationId: string;
    fromAgentId: AgentId;
    toUserId?: string | null;
    triggerReason: string;
    callId?: string | null;
  }): Promise<CommunicationHandoff> {
    const conv = this.store.getConversationById(
      params.organizationId,
      params.productScope,
      params.conversationId,
    );
    const msgs = this.store.listMessages(
      params.organizationId,
      params.productScope,
      params.conversationId,
    );
    const crmContext = conv
      ? await this.lookupCrmContextForPhone({
          organizationId: params.organizationId,
          productScope: params.productScope,
          phoneRaw: conv.contactPhoneE164,
        })
      : null;

    const recentText = msgs
      .slice(-5)
      .map(
        (m) =>
          `${m.direction === 'inbound' ? 'Cliente' : 'Agente'}: ${m.body}`,
      )
      .join(' | ');

    const summary = [
      `Cliente: ${conv?.contactName || 'Desconhecido'} (${conv?.contactPhoneE164 || 'sem número'})`,
      `Motivo: ${params.triggerReason}`,
      crmContext?.found
        ? `CRM (${params.productScope}): ${crmContext.clientName} · Etapa ${crmContext.stage} · ${crmContext.product}`
        : 'CRM: contacto ainda não associado a lead.',
      recentText ? `Últimas mensagens: ${recentText}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const handoff = this.store.saveHandoff({
      id: uid('hnd'),
      organizationId: params.organizationId,
      productScope: params.productScope,
      conversationId: params.conversationId,
      callId: params.callId || null,
      fromAgentId: params.fromAgentId,
      toUserId: params.toUserId || null,
      triggerReason: params.triggerReason,
      summary,
      contextSnapshot: {
        crmContext,
        messageCount: msgs.length,
        lastMessageAt: conv?.lastMessageAt || Date.now(),
      },
      status: 'pending',
      createdAt: Date.now(),
    });

    if (conv) {
      this.store.saveConversation({
        ...conv,
        status: 'human_handoff',
        assignedType: 'human_staff',
        assignedUserId: params.toUserId || null,
        lastMessagePreview: `[Transferido para humano] ${params.triggerReason}`,
        updatedAt: Date.now(),
      });
    }

    this.appendAudit({
      organizationId: params.organizationId,
      productScope: params.productScope,
      actorType: 'ai_agent',
      actorId: params.fromAgentId,
      agentId: params.fromAgentId,
      action: 'communication.human_handoff',
      channelType: conv?.channelType || 'whatsapp',
      decision: 'allowed',
      reason: params.triggerReason,
      resourceType: 'communication_handoff',
      resourceId: handoff.id,
    });

    return handoff;
  }

  async transferCallToHuman(params: {
    organizationId: string;
    productScope: ProductScope;
    callId: string;
    toUserId?: string | null;
    reason: string;
  }): Promise<{
    ok: boolean;
    call?: CommunicationCall;
    handoff?: CommunicationHandoff;
  }> {
    const call = this.store.findCallByAnySid(params.callId);
    if (!call || call.organizationId !== params.organizationId || call.productScope !== params.productScope) {
      return { ok: false };
    }

    const updatedCall = this.store.saveCall({
      ...call,
      status: 'transferred',
      transferredToUserId: params.toUserId || 'human-staff',
      outcome: `Transferida para humano: ${params.reason}`,
      endedAt: Date.now(),
    });

    let handoff: CommunicationHandoff | undefined;
    if (call.conversationId) {
      handoff = await this.createHumanHandoff({
        organizationId: params.organizationId,
        productScope: params.productScope,
        conversationId: call.conversationId,
        fromAgentId: call.agentId || 'olhar-support',
        toUserId: params.toUserId || null,
        triggerReason: params.reason,
        callId: call.id,
      });
    }

    return { ok: true, call: updatedCall, handoff };
  }

  async startAutonomousMission(params: {
    organizationId: string;
    productScope: ProductScope;
    userId: string;
    agentId: AgentId;
    channel: CommChannelType;
    objective: string;
    leadIds?: string[];
    templateId?: string;
    maxTargets?: number;
  }): Promise<{
    ok: boolean;
    status: number;
    error?: string;
    mission: AutonomousMissionRun;
  }> {
    const now = Date.now();
    const agentConfig = this.store.getAgentConfig(
      params.organizationId,
      params.productScope,
      params.agentId,
    );

    const missionId = uid('msn');
    const allLeads = await this.getScopedLeads(
      params.organizationId,
      params.productScope,
    );
    const filteredLeads =
      params.leadIds && params.leadIds.length > 0
        ? allLeads.filter((l) => params.leadIds!.includes(l.id))
        : allLeads;
    const targets = filteredLeads.slice(0, params.maxTargets ?? 10);

    if (!agentConfig.canWorkAutonomously) {
      const blockedMission = this.store.saveMission({
        id: missionId,
        organizationId: params.organizationId,
        productScope: params.productScope,
        agentId: params.agentId,
        requestedByUserId: params.userId,
        objective: params.objective,
        channel: params.channel,
        status: 'stopped',
        totalTargets: targets.length,
        processedTargets: 0,
        sentCount: 0,
        approvalRequiredCount: 0,
        blockedCount: targets.length,
        steps: [],
        reportSummary: `Missão bloqueada: o agente "${params.agentId}" não tem o modo autónomo ativado nas configurações.`,
        startedAt: now,
        updatedAt: now,
        completedAt: now,
      });
      this.appendAudit({
        organizationId: params.organizationId,
        productScope: params.productScope,
        actorType: 'user',
        actorId: params.userId,
        agentId: params.agentId,
        action: 'autonomous.mission.start',
        channelType: params.channel,
        decision: 'denied',
        reason: blockedMission.reportSummary,
        resourceType: 'autonomous_mission',
        resourceId: blockedMission.id,
      });
      return {
        ok: false,
        status: 403,
        error: blockedMission.reportSummary,
        mission: blockedMission,
      };
    }

    if (!isWithinServiceHours(agentConfig, now)) {
      const outsideMission = this.store.saveMission({
        id: missionId,
        organizationId: params.organizationId,
        productScope: params.productScope,
        agentId: params.agentId,
        requestedByUserId: params.userId,
        objective: params.objective,
        channel: params.channel,
        status: 'stopped',
        totalTargets: targets.length,
        processedTargets: 0,
        sentCount: 0,
        approvalRequiredCount: 0,
        blockedCount: targets.length,
        steps: [],
        reportSummary: `Missão bloqueada: fora do horário permitido (${agentConfig.serviceHours.start}–${agentConfig.serviceHours.end} ${agentConfig.serviceHours.timezone}).`,
        startedAt: now,
        updatedAt: now,
        completedAt: now,
      });
      return {
        ok: false,
        status: 403,
        error: outsideMission.reportSummary,
        mission: outsideMission,
      };
    }

    let mission: AutonomousMissionRun = this.store.saveMission({
      id: missionId,
      organizationId: params.organizationId,
      productScope: params.productScope,
      agentId: params.agentId,
      requestedByUserId: params.userId,
      objective: params.objective,
      channel: params.channel,
      status: 'running',
      totalTargets: targets.length,
      processedTargets: 0,
      sentCount: 0,
      approvalRequiredCount: 0,
      blockedCount: 0,
      steps: [],
      reportSummary: 'Em execução...',
      startedAt: now,
      updatedAt: now,
    });

    const steps: AutonomousMissionStep[] = [];
    let sentCount = 0;
    let approvalRequiredCount = 0;
    let blockedCount = 0;

    const template = params.templateId
      ? this.store
          .listTemplates(params.organizationId, params.productScope)
          .find((t) => t.id === params.templateId) || null
      : this.store
          .listTemplates(params.organizationId, params.productScope)
          .find((t) => t.approvalStatus === 'approved') || null;

    for (const lead of targets) {
      const latestMission = this.store.getMissionById(
        params.organizationId,
        params.productScope,
        missionId,
      );
      if (
        latestMission &&
        (latestMission.status === 'paused' || latestMission.status === 'stopped')
      ) {
        mission = latestMission;
        break;
      }

      const phoneE164 = normalizePhoneE164(
        lead.phone || lead.contacts?.[0]?.phone || '',
      );
      if (!isValidE164(phoneE164)) {
        blockedCount += 1;
        steps.push({
          leadId: lead.id,
          leadName: lead.name,
          phoneE164: lead.phone || 'sem número',
          action: 'skipped',
          status: 'blocked',
          detail: 'Telefone ausente ou inválido para formato E.164.',
          timestamp: Date.now(),
        });
        continue;
      }

      const consent = this.store.getConsentByPhone(
        params.organizationId,
        params.productScope,
        phoneE164,
      );
      const stats = this.store.getDailyStats(
        params.organizationId,
        params.productScope,
        params.agentId,
      );
      const budget = this.store.getBudgetPolicy(
        params.organizationId,
        params.productScope,
      );

      if (params.channel === 'whatsapp') {
        const decision = evaluateOutboundWhatsappPolicy({
          agentConfig,
          operationMode: 'autonomous',
          targetPhoneRaw: phoneE164,
          consent,
          isInitiatingNewConversation: true,
          template,
          agentMessagesToday: stats.agentMessagesToday,
          orgMessagesToday: stats.orgMessagesToday,
          orgCostTodayUsd: stats.orgCostTodayUsd,
          budgetPolicy: budget,
        });

        if (!decision.allowed && !decision.requiresApproval) {
          blockedCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'whatsapp',
            status: 'blocked',
            detail: decision.reason || 'Bloqueado por política.',
            timestamp: Date.now(),
          });
          continue;
        }

        const aiDraft = await this.generateAiChannelReply({
          organizationId: params.organizationId,
          productScope: params.productScope,
          agentConfig,
          channelType: 'whatsapp',
          clientPhoneE164: phoneE164,
          clientName: lead.contact || lead.name,
          userPrompt: `Prepara mensagem de prospecção/follow-up com objetivo: ${params.objective}`,
          conversationHistory: [],
        });

        const sendOutcome = await this.sendManualWhatsappMessage({
          organizationId: params.organizationId,
          productScope: params.productScope,
          userId: params.userId,
          agentId: params.agentId,
          toPhoneRaw: phoneE164,
          body: template ? undefined : aiDraft.replyText,
          templateId: template?.id,
          templateVariables: { nome: lead.contact || lead.name },
          leadId: lead.id,
          contactName: lead.contact || lead.name,
          senderType: 'ai_agent',
        });

        if (sendOutcome.requiresApproval) {
          approvalRequiredCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'whatsapp',
            status: 'approval_required',
            detail: 'Mensagem preparada para aprovação humana.',
            timestamp: Date.now(),
          });
        } else if (sendOutcome.ok) {
          sentCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'whatsapp',
            status: 'sent',
            detail: 'Mensagem enviada via Twilio WhatsApp.',
            timestamp: Date.now(),
          });
        } else {
          blockedCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'whatsapp',
            status: 'failed',
            detail: redactSensitiveText(
              sendOutcome.error || 'Falha no envio externo.',
            ),
            timestamp: Date.now(),
          });
        }
      } else {
        const callRes = await this.initiateOutboundCall({
          organizationId: params.organizationId,
          productScope: params.productScope,
          userId: params.userId,
          agentId: params.agentId,
          toPhoneRaw: phoneE164,
          objective: params.objective,
          leadId: lead.id,
          operationMode: 'autonomous',
        });

        if (callRes.requiresApproval) {
          approvalRequiredCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'voice_call',
            status: 'approval_required',
            detail: 'Chamada colocada para aprovação humana.',
            timestamp: Date.now(),
          });
        } else if (callRes.ok) {
          sentCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'voice_call',
            status: 'sent',
            detail: 'Chamada telefónica iniciada.',
            timestamp: Date.now(),
          });
        } else {
          blockedCount += 1;
          steps.push({
            leadId: lead.id,
            leadName: lead.name,
            phoneE164,
            action: 'voice_call',
            status: callRes.status === 403 ? 'blocked' : 'failed',
            detail: redactSensitiveText(callRes.error || 'Chamada não efetuada.'),
            timestamp: Date.now(),
          });
        }
      }
    }

    const finishedStatus: AutonomousMissionRun['status'] =
      mission.status === 'paused' || mission.status === 'stopped'
        ? mission.status
        : 'completed';

    const reportSummary = `Missão "${params.objective}" (${params.channel}): ${steps.length} alvos processados — ${sentCount} enviados, ${approvalRequiredCount} a aguardar aprovação humana, ${blockedCount} bloqueados/falhados.`;

    mission = this.store.saveMission({
      ...mission,
      status: finishedStatus,
      processedTargets: steps.length,
      sentCount,
      approvalRequiredCount,
      blockedCount,
      steps,
      reportSummary,
      updatedAt: Date.now(),
      completedAt: finishedStatus === 'completed' ? Date.now() : null,
    });

    this.appendAudit({
      organizationId: params.organizationId,
      productScope: params.productScope,
      actorType: 'ai_agent',
      actorId: params.agentId,
      agentId: params.agentId,
      action: 'autonomous.mission.finish',
      channelType: params.channel,
      decision: 'allowed',
      reason: reportSummary,
      resourceType: 'autonomous_mission',
      resourceId: mission.id,
    });

    return { ok: true, status: 200, mission };
  }

  controlAutonomousMission(params: {
    organizationId: string;
    productScope: ProductScope;
    missionId: string;
    action: 'pause' | 'resume' | 'stop';
    userId: string;
  }): AutonomousMissionRun | null {
    const existing = this.store.getMissionById(
      params.organizationId,
      params.productScope,
      params.missionId,
    );
    if (!existing) return null;

    const nextStatus: AutonomousMissionRun['status'] =
      params.action === 'pause'
        ? 'paused'
        : params.action === 'stop'
          ? 'stopped'
          : 'running';

    const updated = this.store.saveMission({
      ...existing,
      status: nextStatus,
      updatedAt: Date.now(),
      completedAt: nextStatus === 'stopped' ? Date.now() : existing.completedAt,
    });

    this.appendAudit({
      organizationId: params.organizationId,
      productScope: params.productScope,
      actorType: 'user',
      actorId: params.userId,
      agentId: existing.agentId,
      action: `autonomous.mission.${params.action}`,
      channelType: existing.channel,
      decision: 'allowed',
      reason: `Controlo manual aplicado: ${nextStatus}`,
      resourceType: 'autonomous_mission',
      resourceId: existing.id,
    });

    return updated;
  }
}

export const sharedCommunicationEngine = new AiCommunicationEngine();
