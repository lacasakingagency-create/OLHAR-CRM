import assert from 'node:assert/strict';
import test from 'node:test';
import { IsolatedLeadRecord } from '../../ai/types/ai';
import { AiCommunicationEngine } from '../../../server/communication/communicationEngine';
import {
  handleGetCommunicationState,
  handleTwilioWhatsappWebhookHttp,
} from '../../../server/communication/communicationRouter';
import { CommunicationStore } from '../../../server/communication/communicationStore';
import {
  computeTwilioSignature,
  normalizePhoneE164,
} from '../../../server/communication/twilioSecurity';
import { DeterministicTestProvider } from '../../../server/providers/aiProvider';
import { sharedIsolatedTestRepo } from '../../../server/ai/isolatedTestStore';

function createTestHarness() {
  const store = new CommunicationStore();
  const sentWhatsAppCalls: Array<{ to: string; body: string; contentSid?: string }> = [];
  const createdVoiceCalls: Array<{ to: string; twimlUrl: string }> = [];

  const engine = new AiCommunicationEngine({
    store,
    repo: sharedIsolatedTestRepo,
    provider: new DeterministicTestProvider(),
    dispatcher: {
      sendWhatsApp: async (p) => {
        sentWhatsAppCalls.push({
          to: p.toPhoneE164,
          body: p.body,
          contentSid: p.contentSid,
        });
        return {
          sent: true,
          externalSid: `SM-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          estimatedCostUsd: 0.005,
        };
      },
      createCall: async (p) => {
        createdVoiceCalls.push({
          to: p.toPhoneE164,
          twimlUrl: p.twimlUrl,
        });
        return {
          sent: true,
          externalSid: `CA-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          estimatedCostUsd: 0.014,
        };
      },
    },
  });

  const leadAlfa: IsolatedLeadRecord = {
    id: 'lead-emp-1',
    organizationId: 'org-emp-a',
    name: 'Transportes Atlântico Lda',
    contact: 'Carlos Mendes',
    phone: '+244923111222',
    contacts: [
      {
        id: 'cc-1',
        name: 'Helena Costa',
        phone: '923444555', // Sem +244 para validar normalização E.164
        preferredChannel: 'WhatsApp',
      },
    ],
    product: 'Plano Empresarial',
    stage: 'Proposta',
    source: 'Indicação',
    estimatedValue: 850000,
    generalNotes: 'Interessada em automatizar suporte comercial.',
    events: [
      {
        id: 'ev-1',
        t: Date.now() - 86400_000,
        type: 'Chamada',
        res: 'Atendeu',
        note: 'Pediu envio de proposta atualizada.',
      },
    ],
    createdAt: Date.now() - 172800_000,
    updatedAt: Date.now() - 86400_000,
  };

  engine.syncScopedLeads('org-emp-a', 'olhar-crm', [leadAlfa]);

  return { store, engine, sentWhatsAppCalls, createdVoiceCalls, leadAlfa };
}

test('1-4. Receção WhatsApp assinada, idempotência, identificação CRM E.164, resposta IA e opt-out', async () => {
  const { store, engine, sentWhatsAppCalls } = createTestHarness();

  // Desativar exigência de aprovação humana para resposta automática neste teste
  const cfg = store.getAgentConfig('org-emp-a', 'olhar-crm', 'olhar-support');
  store.upsertAgentConfig({
    ...cfg,
    requiresHumanApproval: false,
    canReceiveMessages: true,
    canSendMessages: true,
  });

  // Associa número WhatsApp exclusivo à org-emp-a / olhar-crm
  store.upsertChannel({
    id: 'chn-wa-a',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    channelType: 'whatsapp',
    provider: 'twilio',
    displayName: 'WhatsApp Comercial Empresa A',
    phoneNumberE164: '+244900000001',
    isActive: true,
    hasServerCredentials: true,
    updatedAt: Date.now(),
  });

  // Valida assinatura Twilio válida vs inválida
  const webhookUrl = 'https://crm.example.com/api/communication/webhooks/twilio-whatsapp';
  const body = {
    MessageSid: 'SM-INBOUND-001',
    From: 'whatsapp:+244923444555', // Contacto secundário de Transportes Atlântico Lda
    To: 'whatsapp:+244900000001',
    Body: 'Olá, quero saber o estado da nossa proposta.',
    ProfileName: 'Helena Costa',
  };

  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  process.env.TWILIO_AUTH_TOKEN = 'test-twilio-secret-token';
  try {
    const invalidRes = await handleTwilioWhatsappWebhookHttp(
      body,
      webhookUrl,
      { 'x-twilio-signature': 'assinatura-falsa' },
      undefined,
      engine,
    );
    assert.equal(invalidRes.status, 403);

    const validSig = computeTwilioSignature(
      process.env.TWILIO_AUTH_TOKEN,
      webhookUrl,
      body,
    );
    const okRes = await handleTwilioWhatsappWebhookHttp(
      body,
      webhookUrl,
      { 'x-twilio-signature': validSig },
      undefined,
      engine,
    );
    assert.equal(okRes.status, 200);
    assert.equal(sentWhatsAppCalls.length, 1);
    assert.equal(sentWhatsAppCalls[0].to, '+244923444555');

    // Retry idempotente com o mesmo MessageSid não pode responder duas vezes
    const retryRes = await handleTwilioWhatsappWebhookHttp(
      body,
      webhookUrl,
      { 'x-twilio-signature': validSig },
      undefined,
      engine,
    );
    assert.equal(retryRes.status, 200);
    assert.equal(sentWhatsAppCalls.length, 1);

    // Verifica persistência na store
    const convs = store.listConversations('org-emp-a', 'olhar-crm');
    assert.equal(convs.length, 1);
    assert.equal(convs[0].leadId, 'lead-emp-1');
    assert.equal(convs[0].contactName, 'Helena Costa');
    const msgs = store.listMessages('org-emp-a', 'olhar-crm', convs[0].id);
    assert.equal(msgs.length, 2);

    // Opt-out via mensagem PARAR bloqueia envios subsequentes
    const optBody = {
      MessageSid: 'SM-INBOUND-002',
      From: 'whatsapp:+244923444555',
      To: 'whatsapp:+244900000001',
      Body: 'PARAR',
    };
    const optSig = computeTwilioSignature(
      process.env.TWILIO_AUTH_TOKEN,
      webhookUrl,
      optBody,
    );
    const optRes = await handleTwilioWhatsappWebhookHttp(
      optBody,
      webhookUrl,
      { 'x-twilio-signature': optSig },
      undefined,
      engine,
    );
    assert.equal(optRes.status, 200);

    const blockedAfterOpt = await engine.sendManualWhatsappMessage({
      organizationId: 'org-emp-a',
      productScope: 'olhar-crm',
      userId: 'u-1',
      agentId: 'olhar-support',
      toPhoneRaw: '+244923444555',
      body: 'Nova mensagem',
    });
    assert.equal(blockedAfterOpt.ok, false);
    assert.equal(blockedAfterOpt.code, 'CONTACT_OPTED_OUT');
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
  }
});

test('2b. Bloqueia mensagem livre fora da janela de 24h e permite com template aprovado', async () => {
  const { store, engine, sentWhatsAppCalls } = createTestHarness();
  const cfg = store.getAgentConfig('org-emp-a', 'olhar-crm', 'olhar-sales');
  store.upsertAgentConfig({
    ...cfg,
    canSendMessages: true,
    canInitiateConversations: true,
    requiresHumanApproval: false,
  });

  // Consentimento registado sem janela de 24h aberta
  store.upsertConsent({
    id: 'cns-24h',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    phoneE164: '+244923111222',
    allowWhatsapp: true,
    allowCalls: true,
    allowAutonomousOutreach: true,
    optedOut: false,
    consentSource: 'crm_manual',
    lastInboundWhatsappAt: null,
    whatsappWindowExpiresAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const blocked = await engine.sendManualWhatsappMessage({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
    body: 'Texto livre sem janela 24h',
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'WHATSAPP_TEMPLATE_REQUIRED');

  const tpl = store.upsertTemplate({
    id: 'tpl-proposta',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    name: 'Follow-up Proposta',
    category: 'utility',
    language: 'pt_PT',
    bodyTemplate: 'Olá {{nome}}, confirmamos a receção da proposta?',
    variables: ['nome'],
    approvalStatus: 'approved',
    createdAt: Date.now(),
  });

  const sentWithTpl = await engine.sendManualWhatsappMessage({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
    templateId: tpl.id,
  });
  assert.equal(sentWithTpl.ok, true);
  assert.equal(sentWhatsAppCalls.length, 1);
  assert.match(sentWhatsAppCalls[0].body, /Carlos Mendes/);
});

test('5-9. Chamada recebida, consulta CRM a meio da chamada, chamada de saída bloqueada/autorizada e handoff humano', async () => {
  const { store, engine, createdVoiceCalls } = createTestHarness();

  store.upsertChannel({
    id: 'chn-voice-a',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    channelType: 'voice',
    provider: 'twilio',
    displayName: 'Linha Voz Empresa A',
    phoneNumberE164: '+244222000100',
    isActive: true,
    hasServerCredentials: true,
    updatedAt: Date.now(),
  });

  // 5. Receção de chamada telefónica identifica cliente pelo número
  const inboundVoice = await engine.handleInboundVoiceWebhook({
    body: {
      CallSid: 'CA-IN-01',
      From: '+244923111222',
      To: '+244222000100',
    },
    fullUrl: 'https://crm.example.com/api/communication/webhooks/twilio-voice',
    publicBaseUrl: 'https://crm.example.com',
  });
  assert.equal(inboundVoice.ok, true);
  assert.match(inboundVoice.twiml, /<Gather|Stream/);
  assert.ok(inboundVoice.call);
  assert.equal(inboundVoice.call!.leadId, 'lead-emp-1');

  // 6 & 8. Turno de conversa de voz + consulta ao CRM a meio da chamada
  const crmMidCall = await engine.lookupCrmContextForPhone({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    phoneRaw: '923111222',
  });
  assert.equal(crmMidCall.found, true);
  assert.equal(crmMidCall.clientName, 'Transportes Atlântico Lda');
  assert.equal(crmMidCall.stage, 'Proposta');

  const turn1 = await engine.handleVoiceGatherTurn({
    callId: inboundVoice.call!.id,
    speechResult: 'Quais as condições do Plano Empresarial?',
  });
  assert.equal(turn1.ok, true);
  assert.match(turn1.twiml, /<Gather/);

  // 9. Transferência para humano na chamada preserva transcrição e resumo
  const transferTurn = await engine.handleVoiceGatherTurn({
    callId: inboundVoice.call!.id,
    speechResult: 'Quero falar com um gerente humano agora.',
  });
  assert.equal(transferTurn.ok, true);
  assert.equal(transferTurn.call?.status, 'transferred');
  const handoffs = store.listHandoffs('org-emp-a', 'olhar-crm');
  assert.equal(handoffs.length, 1);
  assert.match(handoffs[0].summary, /Transportes Atlântico Lda/);

  // 7. Chamada de saída bloqueada sem permissão/consentimento e liberada quando autorizada
  const deniedCall = await engine.initiateOutboundCall({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
  });
  assert.equal(deniedCall.ok, false);
  assert.equal(deniedCall.code, 'AGENT_OUTBOUND_CALLS_DISABLED');

  const salesCfg = store.getAgentConfig('org-emp-a', 'olhar-crm', 'olhar-sales');
  store.upsertAgentConfig({
    ...salesCfg,
    canMakeCalls: true,
    requiresHumanApproval: true,
  });
  store.upsertConsent({
    id: 'cns-voice-1',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    phoneE164: '+244923111222',
    allowWhatsapp: true,
    allowCalls: true,
    allowAutonomousOutreach: false,
    optedOut: false,
    consentSource: 'crm_manual',
    lastInboundWhatsappAt: null,
    whatsappWindowExpiresAt: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  // Sem aprovação explícita fica pendente (202)
  const needsApproval = await engine.initiateOutboundCall({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
  });
  assert.equal(needsApproval.status, 202);
  assert.equal(needsApproval.requiresApproval, true);

  // Com aprovação humana executa a chamada
  const approvedCall = await engine.initiateOutboundCall({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
    objective: 'Fechar proposta',
    alreadyApproved: true,
  });
  assert.equal(approvedCall.ok, true);
  assert.equal(createdVoiceCalls.length, 1);
});

test('10-12. Custos/teto diário, execução autónoma com pausa/paragem e isolamento OLHAR CRM vs RedeAula CRM', async () => {
  const { store, engine } = createTestHarness();

  // 10. Status callback de chamada regista duração e custo e teto diário bloqueia novas ações
  const callRec = store.saveCall({
    id: 'call-cost-1',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    agentId: 'olhar-sales',
    direction: 'inbound',
    fromNumberE164: '+244923111222',
    toNumberE164: '+244222000100',
    status: 'in_progress',
    language: 'pt-AO',
    voiceProvider: 'openai_realtime',
    durationSeconds: 0,
    transcript: 'Conversa teste',
    estimatedCostUsd: 0,
    startedAt: Date.now() - 120_000,
  });

  await engine.handleVoiceStatusCallback({
    callIdOrSid: callRec.id,
    callStatus: 'completed',
    durationSeconds: 180,
    tokensUsed: { in: 120, out: 90 },
  });

  const statsAfterCall = store.getDailyStats('org-emp-a', 'olhar-crm', 'olhar-sales');
  assert.ok(statsAfterCall.orgCostTodayUsd > 0);

  // Define teto muito baixo para forçar bloqueio de orçamento
  store.setBudgetPolicy({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    dailyCostLimitUsd: 0.05,
    dailyMessageLimit: 100,
    dailyCallLimit: 50,
  });
  const salesCfg = store.getAgentConfig('org-emp-a', 'olhar-crm', 'olhar-sales');
  store.upsertAgentConfig({
    ...salesCfg,
    canSendMessages: true,
    canInitiateConversations: true,
    requiresHumanApproval: false,
  });
  store.upsertConsent({
    id: 'cns-budget',
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    phoneE164: '+244923111222',
    allowWhatsapp: true,
    allowCalls: true,
    allowAutonomousOutreach: true,
    optedOut: false,
    consentSource: 'crm_manual',
    lastInboundWhatsappAt: Date.now(),
    whatsappWindowExpiresAt: Date.now() + 3600_000,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  });

  const budgetBlocked = await engine.sendManualWhatsappMessage({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-sales',
    toPhoneRaw: '+244923111222',
    body: 'Mensagem além do teto diário',
  });
  assert.equal(budgetBlocked.ok, false);
  assert.equal(budgetBlocked.code, 'DAILY_COST_LIMIT_EXCEEDED');

  // Restaura orçamento e testa Modo Autónomo + Pausa + Paragem
  store.setBudgetPolicy({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    dailyCostLimitUsd: 20,
    dailyMessageLimit: 100,
    dailyCallLimit: 50,
  });

  const prospCfg = store.getAgentConfig('org-emp-a', 'olhar-crm', 'olhar-prospecting');
  store.upsertAgentConfig({
    ...prospCfg,
    canSendMessages: true,
    canInitiateConversations: true,
    canWorkAutonomously: true,
    requiresHumanApproval: false,
    serviceHours: {
      timezone: 'UTC',
      start: '00:00',
      end: '23:59',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
    },
  });

  const missionRes = await engine.startAutonomousMission({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    userId: 'u-1',
    agentId: 'olhar-prospecting',
    channel: 'whatsapp',
    objective: 'Reativar propostas em aberto',
  });
  assert.equal(missionRes.ok, true);
  assert.equal(missionRes.mission.sentCount, 1);

  const paused = engine.controlAutonomousMission({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    missionId: missionRes.mission.id,
    action: 'pause',
    userId: 'u-1',
  });
  assert.equal(paused?.status, 'paused');

  const stopped = engine.controlAutonomousMission({
    organizationId: 'org-emp-a',
    productScope: 'olhar-crm',
    missionId: missionRes.mission.id,
    action: 'stop',
    userId: 'u-1',
  });
  assert.equal(stopped?.status, 'stopped');

  // 12. Isolamento rigoroso OLHAR CRM vs RedeAula CRM + entre organizações
  const redeAulaLookup = await engine.lookupCrmContextForPhone({
    organizationId: 'org-emp-a',
    productScope: 'redeaula-crm',
    phoneRaw: '+244923111222',
  });
  assert.equal(redeAulaLookup.found, false);

  const otherOrgLookup = await engine.lookupCrmContextForPhone({
    organizationId: 'org-emp-b',
    productScope: 'olhar-crm',
    phoneRaw: '+244923111222',
  });
  assert.equal(otherOrgLookup.found, false);

  const stateRes = await handleGetCommunicationState(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      productScope: 'redeaula-crm',
    },
    { overrideAuthMode: 'isolated-test' },
    engine,
  );
  assert.equal(stateRes.status, 200);
  const body = stateRes.body as { calls: unknown[]; conversations: unknown[] };
  assert.equal(body.calls.length, 0);
  assert.equal(body.conversations.length, 0);
  assert.equal(normalizePhoneE164('923111222'), '+244923111222');
});

test('13. GET /api/communication/state funciona sem credenciais externas (Twilio/OpenAI/Gemini)', async () => {
  const keys = [
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_WHATSAPP_NUMBER',
    'TWILIO_VOICE_NUMBER',
    'TWILIO_WEBHOOK_BASE_URL',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
  ] as const;
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];

  try {
    const { engine } = createTestHarness();
    const res = await handleGetCommunicationState(
      {
        organizationId: 'org-test-alfa',
        userId: 'user-test-owner-alfa',
        productScope: 'olhar-crm',
      },
      { overrideAuthMode: 'isolated-test' },
      engine,
    );
    assert.equal(res.status, 200);
    const body = res.body as {
      integrationStatus: {
        twilioWhatsappConfigured: boolean;
        twilioVoiceConfigured: boolean;
        openaiRealtimeConfigured: boolean;
        openaiApiConfigured: boolean;
        geminiFallbackConfigured: boolean;
      };
      agentConfigs: unknown[];
    };
    assert.equal(body.integrationStatus.twilioWhatsappConfigured, false);
    assert.equal(body.integrationStatus.twilioVoiceConfigured, false);
    assert.equal(body.integrationStatus.openaiRealtimeConfigured, false);
    assert.equal(body.integrationStatus.openaiApiConfigured, false);
    assert.equal(body.integrationStatus.geminiFallbackConfigured, false);
    assert.equal(body.agentConfigs.length, 9);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
