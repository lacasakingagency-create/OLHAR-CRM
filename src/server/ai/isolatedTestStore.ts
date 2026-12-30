import type {
  AgentId,
  AgentMetrics,
  AiAgentRun,
  AiAuditLog,
  AiConversation,
  AiExecutionPolicy,
  AiMessage,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
} from '../../features/ai/types/ai.js';
import type { AiPersistenceRepository } from './supabaseContracts.js';

/**
 * Ambiente de testes completamente isolado.
 * NÃO lê localStorage e NÃO se liga ao Supabase de produção.
 * Todos os dados aqui são fictícios e claramente identificados para testes.
 */

export interface TestDatasetState {
  orgs: IsolatedOrgContext[];
  leads: IsolatedLeadRecord[];
  marketingMetrics: IsolatedMarketingMetric[];
  financeRecords: IsolatedFinanceRecord[];
  policies: Map<string, AiExecutionPolicy>;
  conversations: AiConversation[];
  messages: AiMessage[];
  runs: AiAgentRun[];
  auditLogs: AiAuditLog[];
  agentMetrics: Map<AgentId, AgentMetrics>;
}

const HOUR_MS = 3600 * 1000;

export function createSeededTestState(now = Date.now()): TestDatasetState {
  const orgs: IsolatedOrgContext[] = [
    {
      organizationId: 'org-test-alfa',
      organizationName: '[TESTE] Organização Alfa Comercial',
      userId: 'user-test-owner-alfa',
      userName: 'Helena Teste (Owner)',
      role: 'owner',
    },
    {
      organizationId: 'org-test-alfa',
      organizationName: '[TESTE] Organização Alfa Comercial',
      userId: 'user-test-agent-alfa',
      userName: 'Marco Teste (Agente)',
      role: 'agent',
    },
    {
      organizationId: 'org-test-alfa',
      organizationName: '[TESTE] Organização Alfa Comercial',
      userId: 'user-test-viewer-alfa',
      userName: 'Sofia Teste (Viewer)',
      role: 'viewer',
    },
    {
      organizationId: 'org-test-beta',
      organizationName: '[TESTE] Organização Beta Isolada',
      userId: 'user-test-owner-beta',
      userName: 'Tiago Teste (Owner Beta)',
      role: 'owner',
    },
    {
      organizationId: 'org-test-empty',
      organizationName: '[TESTE] Organização Sem Dados',
      userId: 'user-test-owner-empty',
      userName: 'Clara Teste (Org Vazia)',
      role: 'owner',
    },
  ];

  const leads: IsolatedLeadRecord[] = [
    {
      id: 'test-lead-1',
      organizationId: 'org-test-alfa',
      name: '[FICTÍCIO] Instituto Atlas',
      contact: 'Direção Académica',
      phone: '244900111001',
      email: 'teste-atlas@exemplo.invalid',
      product: 'OLHAR Pro',
      stage: 'Proposta',
      source: 'Visita',
      estimatedValue: 650000,
      generalNotes: 'Proposta anual enviada; aguarda decisão do conselho.',
      nextActionLabel: 'Follow-up da proposta',
      nextActionAt: now - 4 * HOUR_MS, // atrasado
      events: [
        {
          id: 'tev-1',
          t: now - 48 * HOUR_MS,
          type: 'Chamada',
          res: 'Atendeu',
          note: 'Confirmaram interesse no módulo financeiro e pautas.',
        },
      ],
      createdAt: now - 120 * HOUR_MS,
      updatedAt: now - 48 * HOUR_MS,
    },
    {
      id: 'test-lead-2',
      organizationId: 'org-test-alfa',
      name: '[FICTÍCIO] Clínica Sol Nascente',
      contact: 'Dr. Bruno',
      phone: '244900111002',
      product: 'Resolve Express',
      stage: 'Visita agendada',
      source: 'Google Maps',
      estimatedValue: 320000,
      nextActionLabel: 'Demonstração presencial',
      nextActionAt: now + 20 * HOUR_MS,
      events: [
        {
          id: 'tev-2',
          t: now - 24 * HOUR_MS,
          type: 'WhatsApp',
          res: 'Marcou',
          note: 'Solicitou comparação de planos.',
        },
      ],
      createdAt: now - 72 * HOUR_MS,
      updatedAt: now - 24 * HOUR_MS,
    },
    {
      id: 'test-lead-3',
      organizationId: 'org-test-alfa',
      name: '[FICTÍCIO] Academia Delta',
      contact: 'Secretaria',
      phone: '244900111003',
      product: 'OLHAR Pro',
      stage: 'Ganho',
      source: 'Indicação',
      estimatedValue: 500000,
      events: [
        {
          id: 'tev-3',
          t: now - 72 * HOUR_MS,
          type: 'Visita',
          res: 'Atendeu',
          note: 'Contrato anual assinado.',
        },
      ],
      createdAt: now - 240 * HOUR_MS,
      updatedAt: now - 72 * HOUR_MS,
    },
    {
      id: 'test-lead-4',
      organizationId: 'org-test-alfa',
      name: '[FICTÍCIO] Grupo Nadir',
      contact: 'Compras',
      phone: '244900111004',
      product: 'Gestão Pro',
      stage: 'Perdido',
      source: 'Chamada fria',
      estimatedValue: 210000,
      generalNotes: 'Optaram por adiar investimento para o próximo trimestre.',
      events: [
        {
          id: 'tev-4',
          t: now - 96 * HOUR_MS,
          type: 'Chamada',
          res: 'Recusou',
          note: 'Sem orçamento aprovado este mês.',
        },
      ],
      createdAt: now - 160 * HOUR_MS,
      updatedAt: now - 96 * HOUR_MS,
    },
    {
      id: 'test-lead-beta-1',
      organizationId: 'org-test-beta',
      name: '[FICTÍCIO BETA] Empresa Confidencial Beta',
      contact: 'Sra. Inês',
      phone: '244900222001',
      product: 'Gestão Pro',
      stage: 'Negociação',
      source: 'Website',
      estimatedValue: 990000,
      events: [],
      createdAt: now - 30 * HOUR_MS,
      updatedAt: now - 10 * HOUR_MS,
    },
  ];

  const marketingMetrics: IsolatedMarketingMetric[] = [
    {
      id: 'tm-1',
      organizationId: 'org-test-alfa',
      channel: 'Google Maps',
      campaignName: '[TESTE] Prospecção Local Escolas',
      leadsGenerated: 18,
      spend: 45000,
      conversions: 3,
      periodLabel: 'Últimos 30 dias',
    },
    {
      id: 'tm-2',
      organizationId: 'org-test-alfa',
      channel: 'Indicação',
      campaignName: '[TESTE] Programa Parceiros',
      leadsGenerated: 9,
      spend: 10000,
      conversions: 4,
      periodLabel: 'Últimos 30 dias',
    },
  ];

  const financeRecords: IsolatedFinanceRecord[] = [
    {
      id: 'tf-1',
      organizationId: 'org-test-alfa',
      type: 'revenue',
      label: '[TESTE] Faturamento confirmado (Ganho)',
      amount: 500000,
      currency: 'Kz',
      periodLabel: 'Mês corrente',
    },
    {
      id: 'tf-2',
      organizationId: 'org-test-alfa',
      type: 'forecast',
      label: '[TESTE] Receita prevista em funil ativo',
      amount: 970000,
      currency: 'Kz',
      periodLabel: 'Mês corrente',
    },
    {
      id: 'tf-3',
      organizationId: 'org-test-alfa',
      type: 'expense',
      label: '[TESTE] Despesas operacionais de aquisição',
      amount: 55000,
      currency: 'Kz',
      periodLabel: 'Mês corrente',
    },
  ];

  const policies = new Map<string, AiExecutionPolicy>([
    [
      'org-test-alfa',
      {
        id: 'pol-alfa',
        organizationId: 'org-test-alfa',
        allowChat: true,
        allowAssistedMode: true,
        allowAutonomousMode: false,
        allowExternalActions: false,
        maxTokensPerRequest: 1400,
        maxRequestsPerHour: 120,
      },
    ],
    [
      'org-test-beta',
      {
        id: 'pol-beta',
        organizationId: 'org-test-beta',
        allowChat: true,
        allowAssistedMode: true,
        allowAutonomousMode: false,
        allowExternalActions: false,
        maxTokensPerRequest: 1400,
        maxRequestsPerHour: 120,
      },
    ],
    [
      'org-test-empty',
      {
        id: 'pol-empty',
        organizationId: 'org-test-empty',
        allowChat: true,
        allowAssistedMode: true,
        allowAutonomousMode: false,
        allowExternalActions: false,
        maxTokensPerRequest: 1400,
        maxRequestsPerHour: 120,
      },
    ],
  ]);

  return {
    orgs,
    leads,
    marketingMetrics,
    financeRecords,
    policies,
    conversations: [],
    messages: [],
    runs: [],
    auditLogs: [],
    agentMetrics: new Map(),
  };
}

export class IsolatedTestRepository implements AiPersistenceRepository {
  readonly mode = 'isolated-test' as const;
  private state: TestDatasetState;

  constructor(initialState = createSeededTestState()) {
    this.state = initialState;
  }

  reset(): void {
    this.state = createSeededTestState();
  }

  getOrganizations(): IsolatedOrgContext[] {
    return this.state.orgs;
  }

  async resolveOrgContext(
    organizationId: string,
    userId: string,
  ): Promise<IsolatedOrgContext | null> {
    return (
      this.state.orgs.find(
        (o) => o.organizationId === organizationId && o.userId === userId,
      ) || null
    );
  }

  async getLeadsForOrg(organizationId: string): Promise<IsolatedLeadRecord[]> {
    return this.state.leads.filter((l) => l.organizationId === organizationId);
  }

  async getLeadForOrg(
    organizationId: string,
    leadId: string,
  ): Promise<IsolatedLeadRecord | null> {
    return (
      this.state.leads.find(
        (l) => l.organizationId === organizationId && l.id === leadId,
      ) || null
    );
  }

  async getMarketingForOrg(
    organizationId: string,
  ): Promise<IsolatedMarketingMetric[]> {
    return this.state.marketingMetrics.filter(
      (m) => m.organizationId === organizationId,
    );
  }

  async getFinanceForOrg(
    organizationId: string,
  ): Promise<IsolatedFinanceRecord[]> {
    return this.state.financeRecords.filter(
      (f) => f.organizationId === organizationId,
    );
  }

  async getPolicy(organizationId: string): Promise<AiExecutionPolicy> {
    return (
      this.state.policies.get(organizationId) || {
        id: `pol-default-${organizationId}`,
        organizationId,
        allowChat: true,
        allowAssistedMode: true,
        allowAutonomousMode: false,
        allowExternalActions: false,
        maxTokensPerRequest: 1200,
        maxRequestsPerHour: 60,
      }
    );
  }

  async listConversations(
    organizationId: string,
    userId: string,
  ): Promise<AiConversation[]> {
    return this.state.conversations
      .filter(
        (c) =>
          c.organizationId === organizationId &&
          c.userId === userId &&
          c.status === 'active',
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getConversation(
    organizationId: string,
    conversationId: string,
  ): Promise<AiConversation | null> {
    return (
      this.state.conversations.find(
        (c) =>
          c.organizationId === organizationId && c.id === conversationId,
      ) || null
    );
  }

  async saveConversation(conversation: AiConversation): Promise<void> {
    const idx = this.state.conversations.findIndex(
      (c) => c.id === conversation.id,
    );
    if (idx >= 0) {
      this.state.conversations[idx] = conversation;
    } else {
      this.state.conversations.unshift(conversation);
    }
  }

  async listMessages(
    organizationId: string,
    conversationId: string,
  ): Promise<AiMessage[]> {
    return this.state.messages
      .filter(
        (m) =>
          m.organizationId === organizationId &&
          m.conversationId === conversationId,
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  async saveMessage(message: AiMessage): Promise<void> {
    this.state.messages.push(message);
  }

  async findRunByIdempotencyKey(
    organizationId: string,
    idempotencyKey: string,
  ): Promise<AiAgentRun | null> {
    return (
      this.state.runs.find(
        (r) =>
          r.organizationId === organizationId &&
          r.idempotencyKey === idempotencyKey,
      ) || null
    );
  }

  async countRunsLastHour(organizationId: string, userId: string): Promise<number> {
    const oneHourAgo = Date.now() - HOUR_MS;
    return this.state.runs.filter(
      (r) =>
        r.organizationId === organizationId &&
        r.userId === userId &&
        r.createdAt >= oneHourAgo,
    ).length;
  }

  async saveRun(run: AiAgentRun): Promise<void> {
    this.state.runs.push(run);
  }

  recordAgentMetric(
    agentId: AgentId,
    status: 'completed' | 'awaiting_approval' | 'refused' | 'error' | 'aborted',
    latencyMs: number,
  ): void {
    const prev = this.state.agentMetrics.get(agentId) || {
      totalRuns: 0,
      successRuns: 0,
      errorRuns: 0,
      refusedRuns: 0,
      avgLatencyMs: 0,
      lastRunAt: null,
    };
    const nextTotal = prev.totalRuns + 1;
    const isSuccess = status === 'completed' || status === 'awaiting_approval';
    const nextAvg = Math.round(
      (prev.avgLatencyMs * prev.totalRuns + latencyMs) / nextTotal,
    );

    this.state.agentMetrics.set(agentId, {
      totalRuns: nextTotal,
      successRuns: prev.successRuns + (isSuccess ? 1 : 0),
      errorRuns: prev.errorRuns + (status === 'error' ? 1 : 0),
      refusedRuns: prev.refusedRuns + (status === 'refused' ? 1 : 0),
      avgLatencyMs: nextAvg,
      lastRunAt: Date.now(),
    });
  }

  getAgentMetrics(agentId: AgentId): AgentMetrics {
    return (
      this.state.agentMetrics.get(agentId) || {
        totalRuns: 0,
        successRuns: 0,
        errorRuns: 0,
        refusedRuns: 0,
        avgLatencyMs: 0,
        lastRunAt: null,
      }
    );
  }

  async appendAuditLog(log: AiAuditLog): Promise<void> {
    this.state.auditLogs.unshift(log);
  }

  async listAuditLogs(organizationId: string): Promise<AiAuditLog[]> {
    return this.state.auditLogs.filter(
      (l) => l.organizationId === organizationId,
    );
  }
}

export const sharedIsolatedTestRepo = new IsolatedTestRepository();
