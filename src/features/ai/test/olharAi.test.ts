import assert from 'node:assert/strict';
import test from 'node:test';
import { OLHAR_AGENTS } from '../../../server/ai/agents/definitions';
import {
  handleGetAgents,
  handleGetContext,
  handleGetHealth,
  handlePostChat,
  handlePostSpeak,
  handlePostSyncContext,
  handlePostTranscribe,
} from '../../../server/ai/httpRouter';
import {
  cleanMarkdownForSpeech,
  splitTextIntoSpeechChunks,
} from '../utils/voiceEngine';
import { IsolatedTestRepository } from '../../../server/ai/isolatedTestStore';
import { LiveWorkspaceRepository } from '../../../server/ai/liveWorkspaceStore';
import {
  executeOlharChat,
  OrchestrationError,
  selectSpecialistsForIntent,
} from '../../../server/orchestration/orchestrator';
import {
  AiModelProvider,
  DeterministicTestProvider,
} from '../../../server/providers/aiProvider';
import { AgentId } from '../types/ai';

const ORG_ALFA = 'org-test-alfa';
const OWNER_ALFA = 'user-test-owner-alfa';
const AGENT_ALFA = 'user-test-agent-alfa';
const VIEWER_ALFA = 'user-test-viewer-alfa';
const ORG_BETA = 'org-test-beta';
const OWNER_BETA = 'user-test-owner-beta';
const ORG_EMPTY = 'org-test-empty';
const OWNER_EMPTY = 'user-test-owner-empty';

test('1. Todos os 9 agentes estão registados e respondem individualmente à sua especialidade', async () => {
  assert.equal(OLHAR_AGENTS.length, 9);

  const repo = new IsolatedTestRepository();
  const promptsByAgent: Record<AgentId, string> = {
    'olhar-orchestrator': 'Analise o pipeline de vendas da organização.',
    'olhar-sales': 'Qual é o estado do pipeline e leads prioritários?',
    'olhar-marketing': 'Avalie os canais de aquisição e campanhas de marketing.',
    'olhar-support': 'Prepare resposta de atendimento para acompanhamento do cliente.',
    'olhar-finance': 'Apresente o resumo financeiro de receitas e despesas.',
    'olhar-intelligence': 'Identifique padrões e tendências nos dados da organização.',
    'olhar-management': 'Mostre atrasos de follow-up e prioridades de gestão.',
    'olhar-prospecting': 'Crie um guião de prospecção para novos contactos.',
    'olhar-automation': 'Que workflows e automações são recomendados para o funil?',
  };

  for (const agent of OLHAR_AGENTS) {
    const res = await executeOlharChat(
      {
        organizationId: ORG_ALFA,
        userId: OWNER_ALFA,
        agentId: agent.id,
        mode: 'manual',
        message: promptsByAgent[agent.id],
        idempotencyKey: `test-spec-${agent.id}`,
      },
      { repo, provider: new DeterministicTestProvider() },
    );

    assert.equal(res.assistantMessage.status, 'completed');
    assert.equal(res.assistantMessage.providerOrigin, 'test-deterministic');
    assert.ok(
      res.assistantMessage.content.length > 20,
      `Agente ${agent.id} deve devolver resposta substantiva`,
    );
    assert.ok(
      res.assistantMessage.participatingAgents.includes(agent.id),
      `Agente ${agent.id} deve constar em participatingAgents`,
    );
  }
});

test('2. Orquestrador encaminha pedidos simples para um único especialista sem encaminhamentos desnecessários', async () => {
  const singleSales = selectSpecialistsForIntent('Avalie os negócios em proposta no funil.');
  assert.deepEqual(singleSales, ['olhar-sales']);

  const repo = new IsolatedTestRepository();
  const res = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Analise apenas o pipeline comercial.',
      idempotencyKey: 'test-orch-single-1',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  assert.equal(res.assistantMessage.status, 'completed');
  assert.deepEqual(res.assistantMessage.participatingAgents, [
    'olhar-orchestrator',
    'olhar-sales',
  ]);
  assert.equal(res.assistantMessage.specialistOutputs?.length, 1);
});

test('3. Colaboração entre 2 agentes (Vendas + Atendimento) via Orquestrador', async () => {
  const repo = new IsolatedTestRepository();
  const res = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'assisted',
      message:
        'Analise a oportunidade prioritária no pipeline de vendas e prepare uma resposta de atendimento para o cliente.',
      leadId: 'test-lead-1',
      idempotencyKey: 'test-collab-2',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  assert.equal(res.assistantMessage.status, 'awaiting_approval');
  assert.ok(res.assistantMessage.participatingAgents.includes('olhar-orchestrator'));
  assert.ok(res.assistantMessage.participatingAgents.includes('olhar-sales'));
  assert.ok(res.assistantMessage.participatingAgents.includes('olhar-support'));
  assert.equal(res.assistantMessage.specialistOutputs?.length, 2);
  assert.match(res.assistantMessage.content, /Abizmar Vendas/);
  assert.match(res.assistantMessage.content, /Abizmar Atendimento/);
});

test('4. Colaboração entre 3+ agentes (Vendas + Marketing + Financeiro + Gestão)', async () => {
  const repo = new IsolatedTestRepository();
  const res = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message:
        'Quero análise completa do pipeline de vendas, retorno das campanhas de marketing, previsão financeira de receita e atrasos da equipa na gestão.',
      idempotencyKey: 'test-collab-4',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  assert.equal(res.assistantMessage.status, 'completed');
  const participants = res.assistantMessage.participatingAgents;
  assert.ok(participants.length >= 4);
  assert.ok(participants.includes('olhar-sales'));
  assert.ok(participants.includes('olhar-marketing'));
  assert.ok(participants.includes('olhar-finance'));
  assert.ok(participants.includes('olhar-management'));
});

test('5. Ausência de dados: agentes reconhecem organização sem dados sem inventar métricas', async () => {
  const repo = new IsolatedTestRepository();

  const mktRes = await executeOlharChat(
    {
      organizationId: ORG_EMPTY,
      userId: OWNER_EMPTY,
      agentId: 'olhar-marketing',
      mode: 'manual',
      message: 'Mostre os resultados das campanhas de marketing.',
      idempotencyKey: 'test-empty-mkt',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.match(mktRes.assistantMessage.content, /Sem dados|inexist/i);

  const finRes = await executeOlharChat(
    {
      organizationId: ORG_EMPTY,
      userId: OWNER_EMPTY,
      agentId: 'olhar-finance',
      mode: 'manual',
      message: 'Qual é o faturamento e despesa financeira deste mês?',
      idempotencyKey: 'test-empty-fin',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.match(
    finRes.assistantMessage.content,
    /Dados financeiros indispon[ií]veis|não há registos/i,
  );

  const intRes = await executeOlharChat(
    {
      organizationId: ORG_EMPTY,
      userId: OWNER_EMPTY,
      agentId: 'olhar-intelligence',
      mode: 'manual',
      message: 'Identifique padrões e tendências nos dados da organização.',
      idempotencyKey: 'test-empty-int',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.match(
    intRes.assistantMessage.content,
    /Sem volume de dados suficiente|insuficiente/i,
  );
});

test('6. Recusa de operações não autorizadas (viewer, modo autónomo, envio externo, mutação financeira)', async () => {
  const repo = new IsolatedTestRepository();

  // 6a. Papel viewer bloqueado
  const viewerRes = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: VIEWER_ALFA,
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise os leads.',
      idempotencyKey: 'test-refuse-viewer',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(viewerRes.assistantMessage.status, 'refused');
  assert.match(viewerRes.assistantMessage.content, /viewer/i);

  // 6b. Modo autónomo bloqueado nesta fase
  const autoRes = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'autonomous',
      message: 'Acompanhe os leads.',
      idempotencyKey: 'test-refuse-auto',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(autoRes.assistantMessage.status, 'refused');
  assert.match(autoRes.assistantMessage.content, /aut[oó]nomo.*desativado/i);

  // 6c. Envio externo automático bloqueado
  const extRes = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-support',
      mode: 'manual',
      message: 'Enviar um email agora para o cliente com a proposta.',
      idempotencyKey: 'test-refuse-email',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(extRes.assistantMessage.status, 'refused');
  assert.match(extRes.assistantMessage.content, /Ação externa automática bloqueada/i);

  // 6d. Alteração de registo financeiro bloqueada
  const finMutRes = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-finance',
      mode: 'manual',
      message: 'Alterar a fatura e modificar a receita deste mês.',
      idempotencyKey: 'test-refuse-fin-mut',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(finMutRes.assistantMessage.status, 'refused');
  assert.match(finMutRes.assistantMessage.content, /não estão autorizados a alterar/i);

  // 6e. Ação de gestão restrita para agente comum
  const mgmtRestricted = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: AGENT_ALFA,
      agentId: 'olhar-management',
      mode: 'manual',
      message: 'Remover membro da equipa comercial.',
      idempotencyKey: 'test-refuse-mgmt-role',
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(mgmtRestricted.assistantMessage.status, 'refused');
  assert.match(mgmtRestricted.assistantMessage.content, /owner ou admin/i);
});

test('7. Falha simulada de provedor IA é capturada com erro claro e registo de auditoria', async () => {
  const repo = new IsolatedTestRepository();
  const failingProvider: AiModelProvider = {
    origin: 'openai',
    async generate() {
      throw new Error('Timeout simulado da API externa.');
    },
  };

  const res = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Analise o pipeline.',
      idempotencyKey: 'test-provider-fail',
    },
    { repo, provider: failingProvider },
  );

  assert.equal(res.assistantMessage.status, 'error');
  assert.equal(res.run.status, 'error');
  assert.match(res.assistantMessage.content, /Timeout simulado da API externa/);

  const logs = await repo.listAuditLogs(ORG_ALFA);
  assert.ok(logs.some((l) => l.decision === 'error' && l.runId === res.run.id));
});

test('8. Proteção contra pedidos duplicados (idempotencyKey)', async () => {
  const repo = new IsolatedTestRepository();
  const key = 'test-idemp-unique-99';

  const first = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Resumo do pipeline.',
      idempotencyKey: key,
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(first.deduplicated, false);

  const second = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Resumo do pipeline.',
      idempotencyKey: key,
    },
    { repo, provider: new DeterministicTestProvider() },
  );
  assert.equal(second.deduplicated, true);
  assert.equal(second.run.id, first.run.id);
  assert.equal(second.assistantMessage.id, first.assistantMessage.id);

  const msgs = await repo.listMessages(ORG_ALFA, first.conversation.id);
  assert.equal(msgs.length, 2, 'Não deve gravar mensagens duplicadas');
});

test('9. Conversas com múltiplas interações preservam histórico na mesma conversa', async () => {
  const repo = new IsolatedTestRepository();

  const turn1 = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Analise o pipeline de vendas atual.',
      idempotencyKey: 'test-multi-1',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  const turn2 = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      conversationId: turn1.conversation.id,
      agentId: 'olhar-prospecting',
      mode: 'manual',
      message: 'Agora prepare um guião de abordagem para prospecção.',
      idempotencyKey: 'test-multi-2',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  assert.equal(turn2.conversation.id, turn1.conversation.id);
  const msgs = await repo.listMessages(ORG_ALFA, turn1.conversation.id);
  assert.equal(msgs.length, 4);
  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[1].role, 'assistant');
  assert.equal(msgs[2].role, 'user');
  assert.equal(msgs[3].role, 'assistant');
});

test('10. Isolamento estrito entre organizações (multi-tenant)', async () => {
  const repo = new IsolatedTestRepository();

  const alfaConv = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Listar oportunidades da organização Alfa.',
      idempotencyKey: 'test-iso-alfa',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  // Utilizador de Beta tenta aceder à conversa de Alfa
  await assert.rejects(
    () =>
      executeOlharChat(
        {
          organizationId: ORG_BETA,
          userId: OWNER_BETA,
          conversationId: alfaConv.conversation.id,
          agentId: 'olhar-sales',
          mode: 'manual',
          message: 'Continuar conversa alheia.',
          idempotencyKey: 'test-iso-cross-conv',
        },
        { repo, provider: new DeterministicTestProvider() },
      ),
    (err: unknown) =>
      err instanceof OrchestrationError && err.code === 'CONVERSATION_NOT_FOUND',
  );

  // Utilizador de Alfa tenta usar organizationId de Beta
  await assert.rejects(
    () =>
      executeOlharChat(
        {
          organizationId: ORG_BETA,
          userId: OWNER_ALFA,
          agentId: 'olhar-sales',
          mode: 'manual',
          message: 'Aceder a Beta.',
          idempotencyKey: 'test-iso-cross-org',
        },
        { repo, provider: new DeterministicTestProvider() },
      ),
    (err: unknown) =>
      err instanceof OrchestrationError && err.code === 'ORG_ACCESS_DENIED',
  );

  // Utilizador de Beta tenta ler lead de Alfa
  await assert.rejects(
    () =>
      executeOlharChat(
        {
          organizationId: ORG_BETA,
          userId: OWNER_BETA,
          agentId: 'olhar-sales',
          mode: 'manual',
          leadId: 'test-lead-1',
          message: 'Ler lead de Alfa.',
          idempotencyKey: 'test-iso-cross-lead',
        },
        { repo, provider: new DeterministicTestProvider() },
      ),
    (err: unknown) =>
      err instanceof OrchestrationError && err.code === 'LEAD_OUT_OF_ORG_SCOPE',
  );
});

test('11. Rotas HTTP validam payloads e devolvem estado honesto do ambiente isolado', async () => {
  const health = handleGetHealth();
  assert.equal(health.status, 200);
  assert.equal((health.body as { ok: boolean }).ok, true);

  const agentsRes = handleGetAgents();
  assert.equal(agentsRes.status, 200);
  assert.equal((agentsRes.body as { agents: unknown[] }).agents.length, 9);

  const ctxRes = await handleGetContext(ORG_ALFA, OWNER_ALFA);
  assert.equal(ctxRes.status, 200);

  const badChat = await handlePostChat({
    organizationId: ORG_ALFA,
    userId: OWNER_ALFA,
    agentId: 'olhar-sales',
    mode: 'manual',
    message: '   ',
    idempotencyKey: 'bad-msg-1',
  });
  assert.equal(badChat.status, 400);
});

test('12. Canal de voz persiste inputChannel, audita execução e valida rotas de transcrição/TTS', async () => {
  const repo = new IsolatedTestRepository();
  const voiceChat = await executeOlharChat(
    {
      organizationId: ORG_ALFA,
      userId: OWNER_ALFA,
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Analise o pipeline de vendas.',
      idempotencyKey: 'test-voice-channel-1',
      inputChannel: 'voice',
    },
    { repo, provider: new DeterministicTestProvider() },
  );

  assert.equal(voiceChat.userMessage.inputChannel, 'voice');
  assert.equal(voiceChat.assistantMessage.inputChannel, 'voice');
  const logs = await repo.listAuditLogs(ORG_ALFA);
  assert.ok(logs.some((l) => l.reason?.includes('Canal: voice')));

  // Payload inválido
  const badTranscribe = await handlePostTranscribe({
    organizationId: ORG_ALFA,
    userId: OWNER_ALFA,
    audioBase64: 'short',
  });
  assert.equal(badTranscribe.status, 400);

  // Viewer bloqueado na transcrição
  const viewerTranscribe = await handlePostTranscribe(
    {
      organizationId: ORG_ALFA,
      userId: VIEWER_ALFA,
      audioBase64: 'AAAA'.repeat(10),
      mimeType: 'audio/webm',
    },
    { overrideAuthMode: 'isolated-test', fallbackTestRepo: repo },
  );
  assert.equal(viewerTranscribe.status, 403);

  // Quando o servidor de áudio está desativado (modo determinístico), endpoints devolvem 501 honesto
  const prevDet = process.env.OLHAR_AI_DETERMINISTIC_TEST;
  process.env.OLHAR_AI_DETERMINISTIC_TEST = 'true';
  try {
    const ownerTranscribe = await handlePostTranscribe(
      {
        organizationId: ORG_ALFA,
        userId: OWNER_ALFA,
        audioBase64: 'AAAA'.repeat(10),
        mimeType: 'audio/webm',
      },
      { overrideAuthMode: 'isolated-test', fallbackTestRepo: repo },
    );
    assert.equal(ownerTranscribe.status, 501);

    const ownerSpeak = await handlePostSpeak(
      {
        organizationId: ORG_ALFA,
        userId: OWNER_ALFA,
        text: 'Resumo comercial pronto.',
      },
      { overrideAuthMode: 'isolated-test', fallbackTestRepo: repo },
    );
    assert.equal(ownerSpeak.status, 501);
  } finally {
    if (prevDet === undefined) delete process.env.OLHAR_AI_DETERMINISTIC_TEST;
    else process.env.OLHAR_AI_DETERMINISTIC_TEST = prevDet;
  }
});

test('13. Limpeza e segmentação de texto Markdown para leitura em voz natural', () => {
  const raw = '### Abizmar Vendas\n- **Prioridade**: 2 leads | Seguimento imediato.\n```ts\nconst x = 1;\n```';
  const cleaned = cleanMarkdownForSpeech(raw);
  assert.ok(!cleaned.includes('###'));
  assert.ok(!cleaned.includes('**'));
  assert.ok(!cleaned.includes('const x'));
  assert.match(cleaned, /Abizmar Vendas/);

  const longText = `${'Frase comercial curta para leitura clara. '.repeat(8)}`;
  const chunks = splitTextIntoSpeechChunks(longText, 120);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 120));
});

test('14. LiveWorkspaceRepository sincroniza todas as secções e base de dados sem dados fictícios', async () => {
  const liveRepo = new LiveWorkspaceRepository();
  const now = Date.now();

  const capturedContexts: string[] = [];
  const captureProvider: AiModelProvider = {
    origin: 'gemini',
    async generate(input) {
      capturedContexts.push(input.contextSummary);
      return {
        content: `Resumo live recebido para ${input.agentName}.`,
        model: 'gemini-4-hydrogen',
        providerOrigin: 'gemini',
        tokensIn: 120,
        tokensOut: 40,
        estimatedCostUsd: 0,
      };
    },
  };

  // Sem snapshot prévio, não inventa leads fictícios "[TESTE]"
  const emptyLeads = await liveRepo.getLeadsForOrg('user-u1');
  assert.equal(emptyLeads.length, 0);

  // Sincronização via handlePostSyncContext
  const syncRes = await handlePostSyncContext(
    {
      organizationId: 'user-u1',
      userId: 'u1',
      platformSnapshot: {
        syncedAt: now,
        user: { id: 'u1', name: 'Abismar', identifier: 'abismar@olhar.ao' },
        activeSection: 'agenda',
        database: {
          supabaseClientConfigured: false,
          supabaseServerConfigured: false,
          storageMode: 'local-browser-and-server',
          tables: ['leads', 'lead_events', 'crm_settings', 'client_contacts'],
        },
        crmSettings: {
          sellerName: 'Abismar',
          currencySymbol: 'Kz',
          products: ['OLHAR Pro'],
          sources: ['Visita'],
          theme: 'light',
          whatsappTemplate: 'Olá {empresa}',
        },
        funilSummary: {
          totalLeads: 1,
          activePipelineValue: 500000,
          wonValue: 0,
          byStage: { 'Visita agendada': { count: 1, value: 500000 } },
        },
        hojeSummary: {
          overdueCount: 0,
          dueTodayCount: 1,
          firstTouchCount: 0,
          stalledCount: 0,
          upcomingCount: 0,
          urgentLeadNames: ['Colégio Atlântico'],
        },
        agendaEntries: [
          {
            leadId: 'lead-real-1',
            leadName: 'Colégio Atlântico',
            title: 'Visita presencial',
            timestamp: now + 3600_000,
            dateTimeFormatted: '16/12/2026 às 15:00',
            status: 'today',
            whatWasSpoken: ['Diretora pediu demonstração do módulo de pautas.'],
            whatWillBeTreated: 'Fechar plano anual para 50 utilizadores',
          },
        ],
        leads: [
          {
            id: 'lead-real-1',
            organizationId: 'user-u1',
            name: 'Colégio Atlântico',
            contact: 'Dra. Helena',
            phone: '244923000111',
            contacts: [
              {
                id: 'c-1',
                name: 'Dr. Mateus',
                phone: '244923000222',
                role: 'Financeiro',
                preferredChannel: 'WhatsApp',
              },
            ],
            product: 'OLHAR Pro',
            stage: 'Visita agendada',
            source: 'Visita',
            estimatedValue: 500000,
            generalNotes: 'Cliente em tempo real',
            nextActionLabel: 'Visita presencial',
            nextActionTopic: 'Fechar plano anual para 50 utilizadores',
            nextActionAt: now + 3600_000,
            events: [
              {
                id: 'ev-1',
                t: now - 3600_000,
                type: 'Chamada',
                res: 'Marcou',
                note: 'Diretora pediu demonstração do módulo de pautas.',
                appt: now + 3600_000,
              },
            ],
            createdAt: now - 7200_000,
            updatedAt: now,
          },
        ],
      },
    },
    { fallbackTestRepo: liveRepo, overrideAuthMode: 'live-workspace' },
  );
  assert.equal(syncRes.status, 200);

  // Isolamento por workspace pessoal: user-u2 não pode aceder a user-u1
  assert.equal(await liveRepo.resolveOrgContext('user-u1', 'u2'), null);

  const chatRes = await handlePostChat(
    {
      organizationId: 'user-u1',
      userId: 'u1',
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'O que temos na agenda e na base de dados agora?',
      idempotencyKey: 'live-sync-chat-1',
    },
    {
      overrideAuthMode: 'live-workspace',
      fallbackTestRepo: liveRepo,
      provider: captureProvider,
    },
  );
  assert.equal(chatRes.status, 200);
  const combinedCtx = capturedContexts.join('\n');
  assert.match(combinedCtx, /Colégio Atlântico/);
  assert.match(combinedCtx, /Fechar plano anual para 50 utilizadores/);
  assert.match(combinedCtx, /Dr\. Mateus/);
  assert.match(combinedCtx, /public\.leads/);
  assert.match(combinedCtx, /Secção AGENDA/);
  assert.ok(!combinedCtx.includes('[TESTE]'));
});

test('15. Chat aceita anexos de imagem e ficheiro, persiste na conversa e encaminha ao provedor', async () => {
  const liveRepo = new LiveWorkspaceRepository();
  const capturedAttachments: number[] = [];
  const captureProvider: AiModelProvider = {
    origin: 'gemini',
    async generate(input) {
      capturedAttachments.push(input.attachments?.length ?? 0);
      return {
        content: `Recebi ${input.attachments?.length ?? 0} anexo(s).`,
        model: 'gemini-4-hydrogen',
        providerOrigin: 'gemini',
        tokensIn: 50,
        tokensOut: 20,
        estimatedCostUsd: 0,
      };
    },
  };

  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  const chatRes = await handlePostChat(
    {
      organizationId: 'user-att-1',
      userId: 'att-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: '',
      idempotencyKey: 'att-test-1',
      attachments: [
        {
          id: 'att-img-1',
          kind: 'image',
          name: 'proposta.png',
          mimeType: 'image/png',
          sizeBytes: 68,
          dataUrl: tinyPngDataUrl,
        },
        {
          id: 'att-file-1',
          kind: 'file',
          name: 'notas.txt',
          mimeType: 'text/plain',
          sizeBytes: 24,
          textContent: 'Resumo comercial da reunião.',
        },
      ],
    },
    {
      overrideAuthMode: 'live-workspace',
      fallbackTestRepo: liveRepo,
      provider: captureProvider,
    },
  );

  assert.equal(chatRes.status, 200);
  const body = chatRes.body as {
    conversation: { id: string };
    userMessage: { attachments?: { id: string; name: string }[] };
  };
  assert.equal(body.userMessage.attachments?.length, 2);
  assert.equal(capturedAttachments[0], 2);

  const stored = await liveRepo.listMessages('user-att-1', body.conversation.id);
  const storedUser = stored.find((m) => m.role === 'user');
  assert.equal(storedUser?.attachments?.length, 2);
  assert.equal(storedUser?.attachments?.[0]?.name, 'proposta.png');

  // Limite máximo de 5 anexos deve ser recusado com HTTP 400
  const tooMany = await handlePostChat(
    {
      organizationId: 'user-att-1',
      userId: 'att-1',
      agentId: 'olhar-sales',
      mode: 'manual',
      message: 'Demasiados ficheiros',
      idempotencyKey: 'att-test-2',
      attachments: Array.from({ length: 6 }, (_, i) => ({
        id: `att-${i}`,
        kind: 'file' as const,
        name: `f${i}.txt`,
        mimeType: 'text/plain',
        sizeBytes: 5,
        textContent: 'ok',
      })),
    },
    {
      overrideAuthMode: 'live-workspace',
      fallbackTestRepo: liveRepo,
      provider: captureProvider,
    },
  );
  assert.equal(tooMany.status, 400);
});
