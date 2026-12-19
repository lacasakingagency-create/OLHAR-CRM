import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  RealtimeChangePayload,
  RealtimeSubscriptionManager,
  isPayloadAuthorizedForScope,
} from '../../../lib/supabase';
import { OLHAR_AGENTS } from '../../../server/ai/agents/definitions';
import { handlePostChat } from '../../../server/ai/httpRouter';
import { IsolatedTestRepository } from '../../../server/ai/isolatedTestStore';
import { SupabaseAiRepository } from '../../../server/ai/supabaseRepository';
import { AiCommunicationEngine } from '../../../server/communication/communicationEngine';
import {
  handleTwilioVoiceStatusWebhookHttp,
  handleTwilioVoiceTurnWebhookHttp,
  handleTwilioVoiceWebhookHttp,
  handleTwilioWhatsappWebhookHttp,
} from '../../../server/communication/communicationRouter';
import { CommunicationStore } from '../../../server/communication/communicationStore';
import { computeTwilioSignature } from '../../../server/communication/twilioSecurity';
import { DeterministicTestProvider } from '../../../server/providers/aiProvider';

interface FakeChannelInstance {
  listeners: Array<{
    event: string;
    filter: { table: string };
    cb: (payload: {
      eventType: 'INSERT' | 'UPDATE' | 'DELETE';
      new: Record<string, unknown> | null;
      old: Record<string, unknown> | null;
      commit_timestamp?: string;
    }) => void;
  }>;
  statusCb?: (status: string) => void;
  triggerPostgresChange: (
    table: string,
    payload: {
      eventType: 'INSERT' | 'UPDATE' | 'DELETE';
      new: Record<string, unknown> | null;
      old: Record<string, unknown> | null;
      commit_timestamp?: string;
    },
  ) => void;
  triggerStatus: (status: string) => void;
}

function createFakeRealtimeSupabaseClient() {
  const channels: FakeChannelInstance[] = [];
  const removedChannels: FakeChannelInstance[] = [];

  const client = {
    channel(_name: string) {
      const ch: FakeChannelInstance = {
        listeners: [],
        triggerPostgresChange(table, payload) {
          for (const l of this.listeners) {
            if (l.filter.table === table) {
              l.cb(payload);
            }
          }
        },
        triggerStatus(status) {
          this.statusCb?.(status);
        },
      };
      channels.push(ch);

      const api = {
        on(
          event: string,
          filter: { table: string },
          cb: FakeChannelInstance['listeners'][number]['cb'],
        ) {
          ch.listeners.push({ event, filter, cb });
          return api;
        },
        subscribe(cb?: (status: string) => void) {
          ch.statusCb = cb;
          cb?.('SUBSCRIBED');
          return api;
        },
      };
      return api;
    },
    async removeChannel(target: unknown) {
      removedChannels.push(target as FakeChannelInstance);
      return 'ok';
    },
  } as unknown as SupabaseClient;

  return { client, channels, removedChannels };
}

test('SEGURANÇA-1: Isolamento multi-tenant e product_scope no Realtime + deduplicação + cleanup + resync', () => {
  const manager = new RealtimeSubscriptionManager();
  const fake = createFakeRealtimeSupabaseClient();

  const receivedEvents: RealtimeChangePayload[] = [];
  let resyncCalls = 0;

  const orgAlpha = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const orgBeta = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  // Helper unitário de autorização de payload
  assert.equal(
    isPayloadAuthorizedForScope(
      {
        table: 'leads',
        eventType: 'INSERT',
        new: { id: 'l1', organization_id: orgAlpha, product_scope: 'olhar-crm' },
        old: null,
      },
      orgAlpha,
      'olhar-crm',
    ),
    true,
  );
  assert.equal(
    isPayloadAuthorizedForScope(
      {
        table: 'leads',
        eventType: 'INSERT',
        new: { id: 'l2', organization_id: orgBeta, product_scope: 'olhar-crm' },
        old: null,
      },
      orgAlpha,
      'olhar-crm',
    ),
    false,
    'Evento de outra organização deve ser bloqueado no manager Realtime',
  );
  assert.equal(
    isPayloadAuthorizedForScope(
      {
        table: 'communication_messages',
        eventType: 'INSERT',
        new: { id: 'm1', organization_id: orgAlpha, product_scope: 'redeaula-crm' },
        old: null,
      },
      orgAlpha,
      'olhar-crm',
    ),
    false,
    'Evento de outro produto (redeaula-crm vs olhar-crm) deve ser bloqueado',
  );

  const unsubscribe = manager.subscribe({
    organizationId: orgAlpha,
    productScope: 'olhar-crm',
    tables: ['leads', 'notifications', 'communication_messages'],
    client: fake.client,
    onEvent: (payload) => receivedEvents.push(payload),
    onResync: () => {
      resyncCalls += 1;
    },
  });

  assert.equal(manager.getActiveChannelCount(), 1);
  const channel = fake.channels[0];
  assert.ok(channel);

  // Evento autorizado entregue
  channel.triggerPostgresChange('leads', {
    eventType: 'INSERT',
    new: {
      id: 'lead-ok-1',
      organization_id: orgAlpha,
      product_scope: 'olhar-crm',
      updated_at: '2026-12-17T10:00:00Z',
    },
    old: null,
  });
  assert.equal(receivedEvents.length, 1);

  // Mesmo evento duplicado (retry/reconexão) é deduplicado
  channel.triggerPostgresChange('leads', {
    eventType: 'INSERT',
    new: {
      id: 'lead-ok-1',
      organization_id: orgAlpha,
      product_scope: 'olhar-crm',
      updated_at: '2026-12-17T10:00:00Z',
    },
    old: null,
  });
  assert.equal(receivedEvents.length, 1, 'Evento idêntico deve ser deduplicado');

  // Evento cross-tenant descartado mesmo se chegar pelo canal
  channel.triggerPostgresChange('leads', {
    eventType: 'UPDATE',
    new: {
      id: 'lead-leak',
      organization_id: orgBeta,
      product_scope: 'olhar-crm',
      updated_at: '2026-12-17T10:01:00Z',
    },
    old: null,
  });
  assert.equal(receivedEvents.length, 1);

  // Evento cross-product descartado
  channel.triggerPostgresChange('communication_messages', {
    eventType: 'INSERT',
    new: {
      id: 'msg-redeaula',
      organization_id: orgAlpha,
      product_scope: 'redeaula-crm',
      updated_at: '2026-12-17T10:02:00Z',
    },
    old: null,
  });
  assert.equal(receivedEvents.length, 1);

  // Simular queda e reconexão -> dispara resync automático
  channel.triggerStatus('CHANNEL_ERROR');
  channel.triggerStatus('SUBSCRIBED');
  assert.equal(resyncCalls, 1, 'Reconexão após erro deve acionar onResync completo');

  // Cleanup remove canal ativo
  unsubscribe();
  assert.equal(manager.getActiveChannelCount(), 0);
  assert.equal(fake.removedChannels.length, 1);
});

test('SEGURANÇA-2: Assinatura Twilio X-Twilio-Signature obrigatória em TODOS os webhooks (whatsapp, voice, voice-turn, voice-status)', async () => {
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const authToken = 'test-twilio-webhook-secret-123';
  process.env.TWILIO_AUTH_TOKEN = authToken;

  try {
    const store = new CommunicationStore();
    const engine = new AiCommunicationEngine({
      store,
      provider: new DeterministicTestProvider(),
    });

    const waUrl = 'https://crm.example.com/api/communication/webhooks?hook=whatsapp';
    const waBody = {
      MessageSid: 'SM999111',
      From: 'whatsapp:+244923000111',
      To: 'whatsapp:+244923999000',
      Body: 'Olá',
    };

    const waInvalid = await handleTwilioWhatsappWebhookHttp(
      waBody,
      waUrl,
      { 'x-twilio-signature': 'invalid-signature==' },
      { hook: 'whatsapp' },
      engine,
    );
    assert.equal(waInvalid.status, 403);

    const voiceInvalid = await handleTwilioVoiceWebhookHttp(
      { CallSid: 'CA999', From: '+244923000111', To: '+244923999000' },
      'https://crm.example.com/api/communication/webhooks?hook=voice',
      'https://crm.example.com',
      { 'x-twilio-signature': 'invalid==' },
      { hook: 'voice' },
      engine,
    );
    assert.equal(voiceInvalid.status, 403);

    const turnInvalid = await handleTwilioVoiceTurnWebhookHttp(
      { CallSid: 'CA999', SpeechResult: 'Quero ajuda' },
      'https://crm.example.com',
      { hook: 'voice-turn' },
      engine,
      { 'x-twilio-signature': 'invalid==' },
      'https://crm.example.com/api/communication/webhooks?hook=voice-turn',
    );
    assert.equal(turnInvalid.status, 403);

    const statusInvalid = await handleTwilioVoiceStatusWebhookHttp(
      { CallSid: 'CA999', CallStatus: 'completed', CallDuration: '30' },
      { hook: 'voice-status' },
      engine,
      { 'x-twilio-signature': 'invalid==' },
      'https://crm.example.com/api/communication/webhooks?hook=voice-status',
    );
    assert.equal(statusInvalid.status, 403);

    // Assinatura válida é aceite no WhatsApp
    const validSig = computeTwilioSignature(authToken, waUrl, waBody);
    const waValid = await handleTwilioWhatsappWebhookHttp(
      waBody,
      waUrl,
      { 'x-twilio-signature': validSig },
      { hook: 'whatsapp', organizationId: 'org-sig', productScope: 'olhar-crm' },
      engine,
    );
    assert.equal(waValid.status, 200);
  } finally {
    if (prevToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = prevToken;
  }
});

test('SEGURANÇA-3: Bloqueio de escrita client-side em tabelas audit/execução e rejeição de execução autónoma por padrão', async () => {
  const repo = new IsolatedTestRepository();

  // Política padrão bloqueia modo autónomo em OLHAR AI
  const autoBlocked = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-sales',
      mode: 'autonomous',
      message: 'Executa ação autónoma sem aprovação.',
      idempotencyKey: 'sec-auto-block-1',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      provider: new DeterministicTestProvider(),
    },
  );
  assert.equal(autoBlocked.status, 200);
  const autoBody = autoBlocked.body as {
    assistantMessage: { status: string };
  };
  assert.equal(autoBody.assistantMessage.status, 'refused');

  // 9 agentes canónicos carregados sem duplicação
  assert.equal(OLHAR_AGENTS.length, 9);
  assert.equal(new Set(OLHAR_AGENTS.map((a) => a.id)).size, 9);

  // SupabaseAiRepository liga agent_uuid quando ai_agents existe e separa adminClient do userClient
  const insertedRuns: Record<string, unknown>[] = [];
  const fakeUserClient = {
    from(table: string) {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          if (table === 'ai_agents') {
            return { data: { id: 'uuid-agent-sales-999' }, error: null };
          }
          return { data: null, error: null };
        },
      };
    },
  } as unknown as SupabaseClient;

  const fakeAdminClient = {
    from(table: string) {
      return {
        async insert(row: Record<string, unknown>) {
          if (table === 'ai_agent_runs') insertedRuns.push(row);
          return { error: null };
        },
      };
    },
  } as unknown as SupabaseClient;

  const aiRepo = new SupabaseAiRepository(fakeUserClient, fakeAdminClient, 'redeaula-crm');
  await aiRepo.saveRun({
    id: crypto.randomUUID(),
    organizationId: '11111111-1111-4111-8111-111111111111',
    conversationId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    agentId: 'olhar-sales',
    userId: '22222222-2222-4222-8222-222222222222',
    idempotencyKey: 'sec-uuid-run-1',
    providerOrigin: 'openai',
    model: 'gpt-4o-mini',
    status: 'completed',
    tokensIn: 100,
    tokensOut: 50,
    latencyMs: 120,
    createdAt: Date.now(),
  });
  assert.equal(insertedRuns.length, 1);
  assert.equal(insertedRuns[0].agent_uuid, 'uuid-agent-sales-999');
  assert.equal(insertedRuns[0].product_scope, 'redeaula-crm');
});

test('SEGURANÇA-4: Guarda server-only em supabaseAdmin e segregação de escrita privilegiada na comunicação', async () => {
  const { getSupabaseAdminClient, isServiceRoleConfigured } = await import(
    '../../../server/auth/supabaseAdmin'
  );
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'your-service-role-key';
  try {
    assert.equal(isServiceRoleConfigured(), false);
    assert.equal(getSupabaseAdminClient(), null);
  } finally {
    if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
  }

  // Simular ambiente de browser para confirmar bloqueio explícito
  const hadWindow = 'window' in globalThis;
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {};
  try {
    assert.throws(() => isServiceRoleConfigured(), /backend Node\.js\/Vercel/i);
  } finally {
    if (hadWindow) (globalThis as Record<string, unknown>).window = prevWindow;
    else delete (globalThis as Record<string, unknown>).window;
  }

  // Garantir que SupabaseCommunicationRepository escreve registos de auditoria no adminClient (e nunca no userClient)
  const { SupabaseCommunicationRepository } = await import(
    '../../../server/communication/supabaseCommunicationRepo'
  );
  const userWrites: string[] = [];
  const adminWrites: string[] = [];

  const mockUserClient = {
    from(table: string) {
      return {
        async insert() {
          userWrites.push(table);
          return { error: null };
        },
      };
    },
  } as unknown as SupabaseClient;

  const mockAdminClient = {
    from(table: string) {
      return {
        async insert() {
          adminWrites.push(table);
          return { error: null };
        },
        async upsert() {
          adminWrites.push(table);
          return { error: null };
        },
      };
    },
  } as unknown as SupabaseClient;

  const commRepo = new SupabaseCommunicationRepository(
    mockUserClient,
    mockAdminClient,
  );
  const store = new CommunicationStore();
  store.appendAuditLog({
    id: 'audit-sec-1',
    organizationId: '11111111-1111-4111-8111-111111111111',
    productScope: 'olhar-crm',
    actorType: 'system',
    actorId: 'sec-test',
    action: 'security_check',
    channelType: 'whatsapp',
    decision: 'allowed',
    resourceType: 'message',
    resourceId: 'msg-1',
    createdAt: Date.now(),
  });
  await commRepo.syncSnapshotToDb(
    store,
    '11111111-1111-4111-8111-111111111111',
    'olhar-crm',
  );

  assert.deepEqual(userWrites, []);
  assert.deepEqual(adminWrites, ['communication_audit_logs']);
});

