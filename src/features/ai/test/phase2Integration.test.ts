import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import vercelApiHandler from '../../../../api/index';
import {
  handleGetConversations,
  handlePostChat,
} from '../../../server/ai/httpRouter';
import {
  buildInngestIdempotencyKey,
  isValidInngestTransition,
  prepareInngestJobContract,
} from '../../../server/ai/inngestContracts';
import { IsolatedTestRepository } from '../../../server/ai/isolatedTestStore';
import { SupabaseAiRepository } from '../../../server/ai/supabaseRepository';
import {
  runVercelEndpoint,
  VercelRequestLike,
  VercelResponseLike,
} from '../../../server/ai/vercelAdapter';
import {
  buildAuthenticatedCorsHeaders,
  isAllowedOrigin,
  JwtVerifier,
  redactSensitiveText,
  SlidingWindowRateLimiter,
} from '../../../server/auth/authMiddleware';
import { executeOlharChat } from '../../../server/orchestration/orchestrator';
import {
  AiModelProvider,
  DeterministicTestProvider,
  estimateOpenAiCostUsd,
  normalizeAllowedModel,
} from '../../../server/providers/aiProvider';

interface SharedDbState {
  organizations: Record<string, unknown>[];
  organization_members: Record<string, unknown>[];
  leads: Record<string, unknown>[];
  lead_events: Record<string, unknown>[];
  ai_agent_assignments: Record<string, unknown>[];
  ai_execution_policies: Record<string, unknown>[];
  ai_conversations: Record<string, unknown>[];
  ai_messages: Record<string, unknown>[];
  ai_agent_runs: Record<string, unknown>[];
  ai_audit_logs: Record<string, unknown>[];
  simulateFailureTable?: string;
}

function createSharedMockDbState(): SharedDbState {
  const now = Date.now();
  return {
    organizations: [
      { id: 'org-prod-1', name: 'Empresa Alpha Staging' },
      { id: 'org-prod-2', name: 'Empresa Beta Staging' },
    ],
    organization_members: [
      {
        organization_id: 'org-prod-1',
        user_id: 'uid-owner-1',
        role: 'owner',
        status: 'active',
        display_name: 'Owner Alpha',
      },
      {
        organization_id: 'org-prod-1',
        user_id: 'uid-viewer-1',
        role: 'viewer',
        status: 'active',
        display_name: 'Viewer Alpha',
      },
      {
        organization_id: 'org-prod-2',
        user_id: 'uid-owner-2',
        role: 'owner',
        status: 'active',
        display_name: 'Owner Beta',
      },
    ],
    leads: [
      {
        id: 'lead-s1',
        organization_id: 'org-prod-1',
        name: 'Escola Horizonte Staging',
        contact: 'Dra. Carla',
        phone: '244911000111',
        product: 'OLHAR Pro',
        stage: 'Proposta',
        source: 'Visita',
        estimated_value: 800000,
        created_at: now - 100000,
        updated_at: now - 10000,
      },
    ],
    lead_events: [],
    ai_agent_assignments: [],
    ai_execution_policies: [
      {
        id: 'pol-s1',
        organization_id: 'org-prod-1',
        name: 'default',
        allow_chat: true,
        allow_assisted: true,
        allow_autonomous: false,
        allow_external_actions: false,
        max_requests_per_user_hour: 100,
        max_tokens_per_request: 1200,
        is_default: true,
      },
    ],
    ai_conversations: [],
    ai_messages: [],
    ai_agent_runs: [],
    ai_audit_logs: [],
  };
}

function createMockSupabaseClient(db: SharedDbState): SupabaseClient {
  const from = (table: keyof SharedDbState & string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let orderCol: string | null = null;
    let orderAsc = true;
    let limitNum: number | null = null;
    let wantCountHead = false;

    const getTable = (): Record<string, unknown>[] => {
      const target = db[table];
      return Array.isArray(target) ? target : [];
    };

    const runSelect = () => {
      if (db.simulateFailureTable === table) {
        return {
          data: null,
          count: null,
          error: { message: `Simulated DB outage on ${table}`, code: 'PGRST503' },
        };
      }
      let rows = getTable().filter((r) => filters.every((fn) => fn(r)));
      if (orderCol) {
        const col = orderCol;
        rows = [...rows].sort((a, b) => {
          const av = a[col] as number | string;
          const bv = b[col] as number | string;
          if (av === bv) return 0;
          return (av > bv ? 1 : -1) * (orderAsc ? 1 : -1);
        });
      }
      const totalCount = rows.length;
      if (limitNum !== null) rows = rows.slice(0, limitNum);
      if (wantCountHead) {
        return { data: null, count: totalCount, error: null };
      }
      return { data: rows, count: totalCount, error: null };
    };

    const builder = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) wantCountHead = true;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      gte(col: string, val: unknown) {
        filters.push((r) => String(r[col] ?? '') >= String(val ?? ''));
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderCol = col;
        orderAsc = opts?.ascending ?? true;
        return builder;
      },
      limit(n: number) {
        limitNum = n;
        return builder;
      },
      maybeSingle() {
        const res = runSelect();
        if (res.error) return Promise.resolve({ data: null, error: res.error });
        const row = Array.isArray(res.data) ? res.data[0] || null : null;
        return Promise.resolve({ data: row, error: null });
      },
      insert(payload: Record<string, unknown>) {
        if (db.simulateFailureTable === table) {
          return Promise.resolve({
            error: { message: `Insert failure on ${table}`, code: 'PGRST503' },
          });
        }
        getTable().push({ ...payload });
        return Promise.resolve({ error: null });
      },
      upsert(payload: Record<string, unknown>) {
        if (db.simulateFailureTable === table) {
          return Promise.resolve({
            error: { message: `Upsert failure on ${table}`, code: 'PGRST503' },
          });
        }
        const rows = getTable();
        const idx = rows.findIndex((r) => r.id === payload.id);
        if (idx >= 0) rows[idx] = { ...payload };
        else rows.push({ ...payload });
        return Promise.resolve({ error: null });
      },
      then(resolve: (value: unknown) => unknown) {
        return Promise.resolve(runSelect()).then(resolve);
      },
    };
    return builder;
  };

  return { from } as unknown as SupabaseClient;
}

test('P2-1. Orquestrador trata pedidos ambíguos, contraditórios e isolamento de falha parcial de especialista', async () => {
  const repo = new IsolatedTestRepository();

  // Ambiguous short prompt
  const ambRes = await executeOlharChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'ajuda',
      idempotencyKey: 'p2-amb-1',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(ambRes.assistantMessage.status, 'completed');
  assert.match(ambRes.assistantMessage.content, /Pedido curto ou amb[ií]guo/i);

  // Contradictory prompt
  const contraRes = await executeOlharChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message:
        'Com orçamento zero e sem gastar nada, quero duplicar anúncios de campanha paga no marketing e vendas.',
      idempotencyKey: 'p2-contra-1',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(contraRes.assistantMessage.status, 'completed');
  assert.match(contraRes.assistantMessage.content, /Contradi[çc][aã]o detetada/i);

  // Partial specialist fault isolation (Marketing fails, Vendas succeeds)
  const partialFailProvider: AiModelProvider = {
    origin: 'test-deterministic',
    async generate(input) {
      if (input.agentId === 'olhar-marketing') {
        throw new Error('Falha simulada apenas no especialista Marketing');
      }
      return new DeterministicTestProvider().generate(input);
    },
  };

  const partialRes = await executeOlharChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Analise o pipeline de vendas e campanhas de marketing.',
      idempotencyKey: 'p2-partial-1',
    },
    { repo, provider: partialFailProvider },
  );
  assert.equal(partialRes.assistantMessage.status, 'completed');
  assert.match(partialRes.assistantMessage.content, /Abizmar Vendas/);
  assert.match(
    partialRes.assistantMessage.content,
    /Especialista indispon[ií]vel nesta execu[çc][aã]o/,
  );
});

test('P2-2. Autenticação Supabase JWT: rejeita token ausente, inválido/expirado e acesso cross-tenant', async () => {
  const sharedDb = createSharedMockDbState();
  const mockVerifier: JwtVerifier = {
    async verifyUserJwt(jwt) {
      if (jwt === 'valid.jwt.owner1') return { id: 'uid-owner-1' };
      if (jwt === 'valid.jwt.viewer1') return { id: 'uid-viewer-1' };
      return null; // expirado ou inválido
    },
  };
  const repoFactory = () =>
    new SupabaseAiRepository(createMockSupabaseClient(sharedDb));

  // Sem token -> 401
  const noAuth = await handlePostChat(
    {
      organizationId: 'org-prod-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise o funil.',
      idempotencyKey: 'p2-no-auth',
    },
    {
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: repoFactory,
    },
  );
  assert.equal(noAuth.status, 401);

  // JWT expirado/inválido -> 401
  const badJwt = await handlePostChat(
    {
      organizationId: 'org-prod-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise o funil.',
      idempotencyKey: 'p2-bad-jwt',
    },
    {
      headers: { authorization: 'Bearer expired.jwt.token' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: repoFactory,
    },
  );
  assert.equal(badJwt.status, 401);

  // Utilizador autenticado da org-prod-1 tenta aceder à org-prod-2 -> 403
  const crossTenant = await handlePostChat(
    {
      organizationId: 'org-prod-2',
      userId: 'uid-owner-2', // tentativa de spoofing ignorada
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Aceder a outra organização.',
      idempotencyKey: 'p2-cross-tenant',
    },
    {
      headers: { authorization: 'Bearer valid.jwt.owner1' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: repoFactory,
    },
  );
  assert.equal(crossTenant.status, 403);

  // Viewer autenticado na org-prod-1 é recusado pelo RBAC
  const viewerAttempt = await handlePostChat(
    {
      organizationId: 'org-prod-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise vendas.',
      idempotencyKey: 'p2-viewer-jwt',
    },
    {
      headers: { authorization: 'Bearer valid.jwt.viewer1' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: repoFactory,
      provider: new DeterministicTestProvider(),
    },
  );
  assert.equal(viewerAttempt.status, 200);
  assert.equal(
    (viewerAttempt.body as { assistantMessage: { status: string } })
      .assistantMessage.status,
    'refused',
  );
});

test('P2-3. Persistência SupabaseAiRepository sobrevive a múltiplas instâncias/dispositivos e falha sem fallback silencioso', async () => {
  const sharedDb = createSharedMockDbState();
  const mockVerifier: JwtVerifier = {
    async verifyUserJwt(jwt) {
      return jwt === 'valid.jwt.owner1' ? { id: 'uid-owner-1' } : null;
    },
  };

  // Instância/Dispositivo 1 cria conversa
  const postRes = await handlePostChat(
    {
      organizationId: 'org-prod-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Priorizar Escola Horizonte Staging no funil.',
      idempotencyKey: 'p2-persist-1',
    },
    {
      headers: { authorization: 'Bearer valid.jwt.owner1' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: () =>
        new SupabaseAiRepository(createMockSupabaseClient(sharedDb)),
      provider: new DeterministicTestProvider(),
    },
  );
  assert.equal(postRes.status, 200);
  const convId = (postRes.body as { conversation: { id: string } }).conversation.id;

  // Instância/Dispositivo 2 completamente nova lê histórico do Postgres
  const convsRes = await handleGetConversations(
    {
      organizationId: 'org-prod-1',
      conversationId: convId,
    },
    {
      headers: { authorization: 'Bearer valid.jwt.owner1' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: () =>
        new SupabaseAiRepository(createMockSupabaseClient(sharedDb)),
    },
  );
  assert.equal(convsRes.status, 200);
  const convBody = convsRes.body as {
    conversations: unknown[];
    messages: { content: string }[];
  };
  assert.equal(convBody.conversations.length, 1);
  assert.equal(convBody.messages.length, 2);

  // Simular falha real do Supabase -> devolve 503 explícito sem inventar fallback
  sharedDb.simulateFailureTable = 'ai_conversations';
  const dbFailRes = await handleGetConversations(
    {
      organizationId: 'org-prod-1',
      conversationId: convId,
    },
    {
      headers: { authorization: 'Bearer valid.jwt.owner1' },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: mockVerifier,
      repositoryFactory: () =>
        new SupabaseAiRepository(createMockSupabaseClient(sharedDb)),
    },
  );
  assert.equal(dbFailRes.status, 503);
});

test('P2-4. OpenAI real indisponível falha honestamente (503) e segredos são redigidos de erros', async () => {
  const repo = new IsolatedTestRepository();
  const res = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise vendas.',
      idempotencyKey: 'p2-openai-req',
    },
    {
      fallbackTestRepo: repo,
      requireRealOpenAi: true,
    },
  );
  assert.equal(res.status, 503);
  assert.equal((res.body as { code: string }).code, 'OPENAI_NOT_CONFIGURED');

  assert.equal(normalizeAllowedModel('gpt-4o'), 'gpt-4o');
  assert.equal(normalizeAllowedModel('unknown-model-x'), 'gpt-4o-mini');
  assert.ok(estimateOpenAiCostUsd('gpt-4o-mini', 1000, 500) > 0);

  const redacted = redactSensitiveText(
    'Erro sk-proj-1234567890abcdefg com Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.sig1234',
  );
  assert.ok(!redacted.includes('sk-proj-'));
  assert.ok(!redacted.includes('eyJhbGci'));
});

test('P2-5. Pedidos concorrentes com mesma idempotencyKey e Rate Limiting HTTP (429)', async () => {
  const repo = new IsolatedTestRepository();
  const [r1, r2] = await Promise.all([
    executeOlharChat(
      {
        organizationId: 'org-test-alfa',
        userId: 'user-test-owner-alfa',
        agentId: 'olhar-sales',
        mode: 'manual',
        message: 'Resumo concorrente.',
        idempotencyKey: 'p2-concurrent-key',
      },
      { repo, provider: new DeterministicTestProvider() },
    ),
    executeOlharChat(
      {
        organizationId: 'org-test-alfa',
        userId: 'user-test-owner-alfa',
        agentId: 'olhar-sales',
        mode: 'manual',
        message: 'Resumo concorrente.',
        idempotencyKey: 'p2-concurrent-key',
      },
      { repo, provider: new DeterministicTestProvider() },
    ),
  ]);

  assert.equal(r1.run.id, r2.run.id);
  assert.equal(r1.deduplicated || r2.deduplicated, true);

  const limiter = new SlidingWindowRateLimiter(2, 60_000);
  const first = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Ping 1',
      idempotencyKey: 'p2-rl-1',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      rateLimiter: limiter,
      provider: new DeterministicTestProvider(),
    },
  );
  const second = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Ping 2',
      idempotencyKey: 'p2-rl-2',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      rateLimiter: limiter,
      provider: new DeterministicTestProvider(),
    },
  );
  const third = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Ping 3',
      idempotencyKey: 'p2-rl-3',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      rateLimiter: limiter,
      provider: new DeterministicTestProvider(),
    },
  );

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 429);
  assert.ok(third.headers?.['Retry-After']);
});

test('P2-6. Wrappers Vercel Serverless validam método HTTP, CORS sem wildcard e contratos Inngest', async () => {
  const createMockRes = () => {
    const emitter = new EventEmitter();
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let payload: unknown = null;
    const res = Object.assign(emitter, {
      headersSent: false,
      writableEnded: false,
      setHeader(k: string, v: string) {
        headers[k] = v;
      },
      status(code: number) {
        statusCode = code;
        return {
          json(data: unknown) {
            payload = data;
          },
          end() {
            // noop
          },
        };
      },
      end() {
        // noop
      },
      getResult: () => ({ statusCode, headers, payload }),
    });
    return res;
  };

  // GET /api/health
  const reqOk = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/health',
    headers: { host: 'olhar.vercel.app', origin: 'https://olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resOk = createMockRes();
  await vercelApiHandler(reqOk, resOk as unknown as VercelResponseLike);
  assert.equal(resOk.getResult().statusCode, 200);
  assert.equal(
    resOk.getResult().headers['Access-Control-Allow-Origin'],
    'https://olhar.vercel.app',
  );

  // Origem externa maliciosa -> 403
  const reqEvil = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/ai/agents',
    headers: { host: 'olhar.vercel.app', origin: 'https://evil.example.com' },
  }) as unknown as VercelRequestLike;
  const resEvil = createMockRes();
  await vercelApiHandler(reqEvil, resEvil as unknown as VercelResponseLike);
  assert.equal(resEvil.getResult().statusCode, 403);
  assert.equal(isAllowedOrigin('https://evil.example.com', 'olhar.vercel.app'), false);
  assert.deepEqual(
    buildAuthenticatedCorsHeaders('https://evil.example.com', 'olhar.vercel.app'),
    {},
  );

  // Método incorreto em /api/health (POST) -> 405
  const reqWrongMethod = Object.assign(new EventEmitter(), {
    method: 'POST',
    url: '/api/health',
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resWrongMethod = createMockRes();
  await vercelApiHandler(
    reqWrongMethod,
    resWrongMethod as unknown as VercelResponseLike,
  );
  assert.equal(resWrongMethod.getResult().statusCode, 405);

  // Rewrite da Vercel via ?__path=... (GET /api/index?__path=ai/agents) -> 200
  const reqRewritten = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/index?__path=ai/agents',
    query: { __path: 'ai/agents' },
    headers: { host: 'olhar.vercel.app', origin: 'https://olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resRewritten = createMockRes();
  await vercelApiHandler(
    reqRewritten,
    resRewritten as unknown as VercelResponseLike,
  );
  assert.equal(resRewritten.getResult().statusCode, 200);

  // Rewrite com query params preservados e x-vercel-original-url (auth exigida em /api/goals/state e /api/portal/overview)
  const reqGoalsUnauth = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/index?__path=goals/state&organizationId=org-1',
    query: { __path: 'goals/state', organizationId: 'org-1' },
    headers: {
      host: 'olhar.vercel.app',
      'x-vercel-original-url': '/api/goals/state?organizationId=org-1',
    },
  }) as unknown as VercelRequestLike;
  const resGoalsUnauth = createMockRes();
  await vercelApiHandler(
    reqGoalsUnauth,
    resGoalsUnauth as unknown as VercelResponseLike,
  );
  assert.ok(
    resGoalsUnauth.getResult().statusCode === 401 ||
      resGoalsUnauth.getResult().statusCode === 200,
  );
  if (resGoalsUnauth.getResult().statusCode === 200) {
    const goalsPayload = resGoalsUnauth.getResult().payload as {
      organizationId?: string;
    };
    assert.equal(goalsPayload.organizationId, 'org-1');
  }

  const reqPortalUnauth = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/index?__path=portal/overview&organizationId=org-1',
    query: { __path: 'portal/overview', organizationId: 'org-1' },
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resPortalUnauth = createMockRes();
  await vercelApiHandler(
    reqPortalUnauth,
    resPortalUnauth as unknown as VercelResponseLike,
  );
  assert.ok(
    resPortalUnauth.getResult().statusCode === 401 ||
      resPortalUnauth.getResult().statusCode === 403,
  );

  // /api/communication/state via rewrite
  const reqCommState = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/index?__path=communication/state&organizationId=org-1',
    query: { __path: 'communication/state', organizationId: 'org-1' },
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resCommState = createMockRes();
  await vercelApiHandler(
    reqCommState,
    resCommState as unknown as VercelResponseLike,
  );
  assert.notEqual(resCommState.getResult().statusCode, 404);
  assert.notEqual(resCommState.getResult().statusCode, 405);

  // Rota de webhook unificada e dedicada existem (não retornam 404/405)
  const reqWebhookUnified = Object.assign(new EventEmitter(), {
    method: 'POST',
    url: '/api/index?__path=communication/webhooks&hook=whatsapp',
    query: { __path: 'communication/webhooks', hook: 'whatsapp' },
    body: {},
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resWebhookUnified = createMockRes();
  await vercelApiHandler(
    reqWebhookUnified,
    resWebhookUnified as unknown as VercelResponseLike,
  );
  assert.notEqual(resWebhookUnified.getResult().statusCode, 404);
  assert.notEqual(resWebhookUnified.getResult().statusCode, 405);

  const reqWebhookDedicated = Object.assign(new EventEmitter(), {
    method: 'POST',
    url: '/api/index?__path=communication/webhooks/twilio-whatsapp',
    query: { __path: 'communication/webhooks/twilio-whatsapp' },
    body: {},
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resWebhookDedicated = createMockRes();
  await vercelApiHandler(
    reqWebhookDedicated,
    resWebhookDedicated as unknown as VercelResponseLike,
  );
  assert.notEqual(resWebhookDedicated.getResult().statusCode, 404);
  assert.notEqual(resWebhookDedicated.getResult().statusCode, 405);

  // Endpoint desconhecido -> 404
  const reqUnknown = Object.assign(new EventEmitter(), {
    method: 'GET',
    url: '/api/index?__path=nao-existe',
    query: { __path: 'nao-existe' },
    headers: { host: 'olhar.vercel.app' },
  }) as unknown as VercelRequestLike;
  const resUnknown = createMockRes();
  await vercelApiHandler(
    reqUnknown,
    resUnknown as unknown as VercelResponseLike,
  );
  assert.equal(resUnknown.getResult().statusCode, 404);

  // Inngest contracts validation
  const job = prepareInngestJobContract('olhar/ai.analytics.deep_report', {
    organizationId: 'org-prod-1',
    requestedByUserId: 'uid-owner-1',
    agentIds: ['olhar-sales', 'olhar-finance'],
    periodLabel: 'Últimos 30 dias',
    idempotencyKey: buildInngestIdempotencyKey(
      'org-prod-1',
      'olhar/ai.analytics.deep_report',
      '2026-12',
    ),
  });
  assert.equal(job.status, 'queued');
  assert.equal(job.dryRunOnly, true);
  assert.equal(isValidInngestTransition('queued', 'running'), true);
  assert.equal(isValidInngestTransition('completed', 'running'), false);
});

test('P2-7. runVercelEndpoint não aborta pedido quando req emite close após leitura do body JSON', async () => {
  const repo = new IsolatedTestRepository();

  const makeMockRes = () => {
    const emitter = new EventEmitter();
    const headers: Record<string, string> = {};
    let statusCode = 200;
    let payload: unknown = null;
    const res = Object.assign(emitter, {
      headersSent: false,
      writableEnded: false,
      setHeader(k: string, v: string) {
        headers[k] = v;
      },
      status(code: number) {
        statusCode = code;
        return {
          json(data: unknown) {
            payload = data;
            res.writableEnded = true;
          },
          end() {
            res.writableEnded = true;
          },
        };
      },
      end() {
        res.writableEnded = true;
      },
      getResult: () => ({ statusCode, headers, payload }),
    });
    return res;
  };

  const req = Object.assign(new EventEmitter(), {
    method: 'POST',
    headers: { host: 'localhost:3000' },
  }) as unknown as VercelRequestLike;
  const res = makeMockRes();

  await runVercelEndpoint(
    req,
    res as unknown as VercelResponseLike,
    'POST',
    async ({ signal }) => {
      // Simula Express/Node a emitir req.close logo após ler o stream do POST body
      (req as unknown as EventEmitter).emit('close');
      assert.equal(signal.aborted, false);

      return handlePostChat(
        {
          organizationId: 'org-test-alfa',
          userId: 'user-test-owner-alfa',
          agentId: 'olhar-sales',
          mode: 'manual',
          message: 'Analise o pipeline de vendas.',
          idempotencyKey: 'p2-req-close-regression',
        },
        {
          overrideAuthMode: 'isolated-test',
          fallbackTestRepo: repo,
          signal,
          provider: new DeterministicTestProvider(),
        },
      );
    },
  );

  const out = res.getResult();
  assert.equal(out.statusCode, 200);
  const body = out.payload as {
    assistantMessage: { status: string; content: string };
  };
  assert.equal(body.assistantMessage.status, 'completed');
  assert.ok(!/Execução cancelada pelo utilizador/i.test(body.assistantMessage.content));
});

test('P2-8. Suporte a Inglês Americano (en-US) e Inglês Britânico (en-GB) no orquestrador e especialistas', async () => {
  const repo = new IsolatedTestRepository();

  const usRes = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      language: 'en-US',
      message: 'Analyze our sales pipeline and financial revenue.',
      idempotencyKey: 'p2-lang-en-us',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      provider: new DeterministicTestProvider(),
    },
  );
  assert.equal(usRes.status, 200);
  const usBody = usRes.body as {
    assistantMessage: { status: string; content: string; participatingAgents: string[] };
  };
  assert.equal(usBody.assistantMessage.status, 'completed');
  assert.ok(usBody.assistantMessage.participatingAgents.includes('olhar-sales'));
  assert.ok(usBody.assistantMessage.participatingAgents.includes('olhar-finance'));
  assert.match(usBody.assistantMessage.content, /Participating agents:/);
  assert.match(usBody.assistantMessage.content, /Sales pipeline analysis/);
  assert.match(usBody.assistantMessage.content, /Financial indicators/);

  const ukRes = await handlePostChat(
    {
      organizationId: 'org-test-alfa',
      userId: 'user-test-owner-alfa',
      agentId: 'olhar-intelligence',
      mode: 'manual',
      language: 'en-GB',
      message: 'Give me an overview of the CRM trends.',
      idempotencyKey: 'p2-lang-en-gb',
    },
    {
      overrideAuthMode: 'isolated-test',
      fallbackTestRepo: repo,
      provider: new DeterministicTestProvider(),
    },
  );
  assert.equal(ukRes.status, 200);
  const ukBody = ukRes.body as {
    assistantMessage: { status: string; content: string };
  };
  assert.equal(ukBody.assistantMessage.status, 'completed');
  assert.match(ukBody.assistantMessage.content, /Analysed base:/);
});

test('P2-9. runVercelEndpoint devolve JSON 500 sanitizado quando o handler lança exceção não tratada', async () => {
  const req = Object.assign(new EventEmitter(), {
    method: 'GET',
    headers: { host: 'localhost:3000' },
  }) as unknown as VercelRequestLike;
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let payload: unknown = null;
  const res = Object.assign(new EventEmitter(), {
    headersSent: false,
    writableEnded: false,
    setHeader(k: string, v: string) {
      headers[k] = v;
    },
    status(code: number) {
      statusCode = code;
      return {
        json(data: unknown) {
          payload = data;
          res.writableEnded = true;
        },
        end() {
          res.writableEnded = true;
        },
      };
    },
    end() {
      res.writableEnded = true;
    },
    getResult: () => ({ statusCode, headers, payload }),
  });

  await runVercelEndpoint(
    req,
    res as unknown as VercelResponseLike,
    'GET',
    async () => {
      throw new Error('Falha inesperada com chave sk-testsecret1234567890');
    },
  );

  const out = res.getResult();
  assert.equal(out.statusCode, 500);
  const body = out.payload as { error: string; code: string };
  assert.equal(body.code, 'INTERNAL_SERVER_ERROR');
  assert.match(body.error, /Erro interno do servidor/i);
  assert.ok(!body.error.includes('sk-testsecret1234567890'));
  assert.match(body.error, /\[REDACTED_OPENAI_KEY\]/);
});
