import assert from 'node:assert/strict';
import test from 'node:test';
import { OLHAR_AGENTS } from '../../../server/ai/agents/definitions';
import {
  handleGetAgents,
  handleGetContext,
  handleGetHealth,
  handlePostChat,
  handlePostSpeak,
  handlePostTranscribe,
} from '../../../server/ai/httpRouter';
import {
  cleanMarkdownForSpeech,
  splitTextIntoSpeechChunks,
} from '../utils/voiceEngine';
import { IsolatedTestRepository } from '../../../server/ai/isolatedTestStore';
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
  assert.match(res.assistantMessage.content, /OLHAR Vendas/);
  assert.match(res.assistantMessage.content, /OLHAR Atendimento/);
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
    { repo },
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
        { repo },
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
        { repo },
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
        { repo },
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
    { repo },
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
  const viewerTranscribe = await handlePostTranscribe({
    organizationId: ORG_ALFA,
    userId: VIEWER_ALFA,
    audioBase64: 'AAAA'.repeat(10),
    mimeType: 'audio/webm',
  });
  assert.equal(viewerTranscribe.status, 403);

  // Sem OPENAI_API_KEY, endpoints de áudio devolvem 501 honesto
  const ownerTranscribe = await handlePostTranscribe({
    organizationId: ORG_ALFA,
    userId: OWNER_ALFA,
    audioBase64: 'AAAA'.repeat(10),
    mimeType: 'audio/webm',
  });
  assert.equal(ownerTranscribe.status, 501);

  const ownerSpeak = await handlePostSpeak({
    organizationId: ORG_ALFA,
    userId: OWNER_ALFA,
    text: 'Resumo comercial pronto.',
  });
  assert.equal(ownerSpeak.status, 501);
});

test('13. Limpeza e segmentação de texto Markdown para leitura em voz natural', () => {
  const raw = '### OLHAR Vendas\n- **Prioridade**: 2 leads | Seguimento imediato.\n```ts\nconst x = 1;\n```';
  const cleaned = cleanMarkdownForSpeech(raw);
  assert.ok(!cleaned.includes('###'));
  assert.ok(!cleaned.includes('**'));
  assert.ok(!cleaned.includes('const x'));
  assert.match(cleaned, /OLHAR Vendas/);

  const longText = `${'Frase comercial curta para leitura clara. '.repeat(8)}`;
  const chunks = splitTextIntoSpeechChunks(longText, 120);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks.every((c) => c.length <= 120));
});
