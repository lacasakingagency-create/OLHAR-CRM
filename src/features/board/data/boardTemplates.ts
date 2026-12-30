import type { CrmSettings, Lead } from '../../../types/crm';
import type { EnterpriseStructureSnapshot } from '../../../types/enterprise';
import { getActionTiming, isTerminalStage } from '../../../utils/crmHelpers';
import type {
  BoardCategory,
  BoardConnector,
  BoardElement,
} from '../types/board';

export interface BoardTemplateContext {
  orgName: string;
  leads: Lead[];
  settings: CrmSettings;
  enterpriseStructure: EnterpriseStructureSnapshot;
  userName: string;
  userId: string;
}

export interface BoardTemplateDefinition {
  id: string;
  title: string;
  category: BoardCategory;
  description: string;
  elementCountLabel: string;
  build: (ctx: BoardTemplateContext) => {
    elements: BoardElement[];
    connectors: BoardConnector[];
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function buildMindmapStrategy(ctx: BoardTemplateContext) {
  const now = Date.now();
  const rootId = makeId('mm-root');
  const activeLeads = ctx.leads.filter((l) => !isTerminalStage(l.stage));
  const wonLeads = ctx.leads.filter((l) => l.stage === 'Ganho');
  const products = ctx.settings.products.slice(0, 3);
  const channels = ctx.settings.sources.slice(0, 3);
  const branches = ctx.enterpriseStructure.branches.slice(0, 3);

  const b1 = makeId('mm');
  const b2 = makeId('mm');
  const b3 = makeId('mm');
  const b4 = makeId('mm');

  const elements: BoardElement[] = [
    {
      id: rootId,
      type: 'mindmap',
      x: 420,
      y: 260,
      width: 240,
      height: 110,
      title: `Estratégia Comercial\n${ctx.orgName}`,
      content: `${ctx.leads.length} leads no CRM · ${activeLeads.length} ativos · ${wonLeads.length} ganhos`,
      color: '#6A381F',
      textColor: '#FFFFB3',
      zIndex: 4,
      meta: { level: 0 },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: b1,
      type: 'mindmap',
      x: 80,
      y: 80,
      width: 240,
      height: 105,
      title: 'Produtos e Ofertas',
      content:
        products.length > 0
          ? products.map((p) => `• ${p}`).join('\n')
          : '• Definir catálogo principal\n• Pacote de entrada\n• Upsell / recorrência',
      color: '#FDE68A',
      textColor: '#451A03',
      zIndex: 2,
      meta: { level: 1, parentId: rootId },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: b2,
      type: 'mindmap',
      x: 780,
      y: 80,
      width: 240,
      height: 105,
      title: 'Canais de Aquisição',
      content:
        channels.length > 0
          ? channels.map((c) => `• ${c}`).join('\n')
          : '• WhatsApp Business\n• Indicações\n• Campanhas pagas',
      color: '#BAE6FD',
      textColor: '#0C4A6E',
      zIndex: 2,
      meta: { level: 1, parentId: rootId },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: b3,
      type: 'mindmap',
      x: 80,
      y: 440,
      width: 240,
      height: 105,
      title: 'Expansão & Filiais',
      content:
        branches.length > 0
          ? branches.map((b) => `• ${b.name}${b.city ? ` (${b.city})` : ''}`).join('\n')
          : '• Consolidar sede\n• Estruturar equipas\n• Padrão de atendimento',
      color: '#BBF7D0',
      textColor: '#14532D',
      zIndex: 2,
      meta: { level: 1, parentId: rootId },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: b4,
      type: 'goal',
      x: 780,
      y: 430,
      width: 250,
      height: 130,
      title: 'Meta Comercial Trimestral',
      content: 'Converter pipeline ativo e recuperar leads sem resposta.',
      color: '#FFFFB3',
      textColor: '#3D2212',
      zIndex: 3,
      meta: {
        goalKind: 'financial',
        currencyCode: ctx.settings.currencySymbol === '€' ? 'EUR' : ctx.settings.currencySymbol === '$' ? 'USD' : 'AOA',
        periodicity: 'quarterly',
        targetAmount: 0,
      },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
  ];

  const connectors: BoardConnector[] = [
    { id: makeId('c'), fromId: rootId, toId: b1, fromSide: 'left', toSide: 'right', color: '#6A381F', style: 'bezier', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: rootId, toId: b2, fromSide: 'right', toSide: 'left', color: '#6A381F', style: 'bezier', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: rootId, toId: b3, fromSide: 'left', toSide: 'right', color: '#6A381F', style: 'bezier', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: rootId, toId: b4, fromSide: 'right', toSide: 'left', color: '#6A381F', style: 'bezier', arrowEnd: true, updatedAt: now },
  ];

  return { elements, connectors };
}

function buildFlowchartSupport(ctx: BoardTemplateContext) {
  const now = Date.now();
  const n1 = makeId('fc');
  const n2 = makeId('fc');
  const n3 = makeId('fc');
  const n4 = makeId('fc');
  const n5 = makeId('fc');
  const n6 = makeId('fc');

  const elements: BoardElement[] = [
    {
      id: n1,
      type: 'flowchart',
      x: 60,
      y: 220,
      width: 190,
      height: 82,
      title: '1. Entrada do Lead',
      content: 'WhatsApp, Telefone ou Formulário',
      color: '#BAE6FD',
      textColor: '#0C4A6E',
      zIndex: 2,
      meta: { shape: 'pill' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: n2,
      type: 'flowchart',
      x: 310,
      y: 220,
      width: 210,
      height: 82,
      title: '2. Triagem IA / BRAIN',
      content: 'Qualifica interesse, produto e urgência',
      color: '#FFFFB3',
      textColor: '#3D2212',
      zIndex: 2,
      meta: { shape: 'rounded' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: n3,
      type: 'flowchart',
      x: 580,
      y: 195,
      width: 190,
      height: 132,
      title: 'Decisão',
      content: 'Caso complexo ou proposta?',
      color: '#FDE68A',
      textColor: '#451A03',
      zIndex: 2,
      meta: { shape: 'diamond' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: n4,
      type: 'flowchart',
      x: 840,
      y: 90,
      width: 220,
      height: 86,
      title: 'Handoff Humano',
      content: 'Equipa comercial assume no CRM',
      color: '#FED7AA',
      textColor: '#431407',
      zIndex: 2,
      meta: { shape: 'rect' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: n5,
      type: 'flowchart',
      x: 840,
      y: 340,
      width: 220,
      height: 86,
      title: 'Resposta & Agendamento',
      content: 'Confirma visita e regista no CRM',
      color: '#BBF7D0',
      textColor: '#14532D',
      zIndex: 2,
      meta: { shape: 'rect' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: n6,
      type: 'sticky',
      x: 310,
      y: 365,
      width: 220,
      height: 130,
      title: 'SLA de Atendimento',
      content: 'Responder novos contactos em menos de 15 minutos e registar próximo passo.',
      color: '#FFFFB3',
      textColor: '#3D2212',
      zIndex: 3,
      meta: { tag: 'Regra Operacional' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
  ];

  const connectors: BoardConnector[] = [
    { id: makeId('c'), fromId: n1, toId: n2, fromSide: 'right', toSide: 'left', color: '#6A381F', style: 'straight', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: n2, toId: n3, fromSide: 'right', toSide: 'left', color: '#6A381F', style: 'straight', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: n3, toId: n4, fromSide: 'top', toSide: 'left', label: 'Sim', color: '#C2410C', style: 'orthogonal', arrowEnd: true, updatedAt: now },
    { id: makeId('c'), fromId: n3, toId: n5, fromSide: 'bottom', toSide: 'left', label: 'Não', color: '#15803D', style: 'orthogonal', arrowEnd: true, updatedAt: now },
  ];

  return { elements, connectors };
}

function buildOrgChart(ctx: BoardTemplateContext) {
  const now = Date.now();
  const elements: BoardElement[] = [];
  const connectors: BoardConnector[] = [];

  const rootId = makeId('org-root');
  const primaryCompany = ctx.enterpriseStructure.companies[0];
  elements.push({
    id: rootId,
    type: 'orgnode',
    x: 430,
    y: 50,
    width: 250,
    height: 112,
    title: primaryCompany?.name || ctx.orgName,
    content: primaryCompany?.industry || 'Direção Executiva',
    color: '#6A381F',
    textColor: '#FFFFB3',
    zIndex: 3,
    meta: { role: 'Direção Geral', person: ctx.userName, department: 'Administração' },
    updatedAt: now,
    updatedBy: ctx.userId,
  });

  const branches = ctx.enterpriseStructure.branches;
  const departments = ctx.enterpriseStructure.departments;
  const teams = ctx.enterpriseStructure.teams;

  const row1Nodes =
    departments.length > 0
      ? departments.slice(0, 4).map((d) => ({
          id: d.id,
          name: d.name,
          subtitle: d.description || 'Departamento operacional',
          role: 'Responsável de Depto.',
        }))
      : branches.length > 0
        ? branches.slice(0, 4).map((b) => ({
            id: b.id,
            name: b.name,
            subtitle: b.city || 'Unidade operacional',
            role: 'Gestor de Filial',
          }))
        : [
            { id: 'd-com', name: 'Comercial & Vendas', subtitle: 'Prospecção e fecho', role: 'Diretor Comercial' },
            { id: 'd-mkt', name: 'Marketing & Growth', subtitle: 'Campanhas e leads', role: 'Gestor de Marketing' },
            { id: 'd-atd', name: 'Atendimento', subtitle: 'WhatsApp, Voz e Suporte', role: 'Líder de Atendimento' },
            { id: 'd-fin', name: 'Financeiro & Metas', subtitle: 'Faturamento e comissões', role: 'Controller' },
          ];

  const startX = Math.max(40, 555 - (row1Nodes.length * 255) / 2);
  const createdDeptIds: string[] = [];

  row1Nodes.forEach((node, idx) => {
    const id = makeId(`org-d-${idx}`);
    createdDeptIds.push(id);
    elements.push({
      id,
      type: 'orgnode',
      x: startX + idx * 260,
      y: 230,
      width: 230,
      height: 112,
      title: node.name,
      content: node.subtitle,
      color: '#FDE68A',
      textColor: '#451A03',
      zIndex: 2,
      meta: { role: node.role, person: 'A atribuir', department: node.name, unitId: node.id },
      updatedAt: now,
      updatedBy: ctx.userId,
    });
    connectors.push({
      id: makeId('c'),
      fromId: rootId,
      toId: id,
      fromSide: 'bottom',
      toSide: 'top',
      color: '#6A381F',
      style: 'orthogonal',
      arrowEnd: true,
      updatedAt: now,
    });
  });

  if (teams.length > 0) {
    teams.slice(0, 4).forEach((t, idx) => {
      const parentId = createdDeptIds[idx % createdDeptIds.length] || rootId;
      const tid = makeId(`org-t-${idx}`);
      elements.push({
        id: tid,
        type: 'orgnode',
        x: startX + idx * 260,
        y: 410,
        width: 230,
        height: 100,
        title: t.name,
        content: t.description || 'Equipa comercial',
        color: '#F5EFE6',
        textColor: '#2D1A0E',
        zIndex: 2,
        meta: { role: 'Equipa', person: 'Líder a definir', unitId: t.id },
        updatedAt: now,
        updatedBy: ctx.userId,
      });
      connectors.push({
        id: makeId('c'),
        fromId: parentId,
        toId: tid,
        fromSide: 'bottom',
        toSide: 'top',
        color: '#8C6D58',
        style: 'orthogonal',
        arrowEnd: true,
        updatedAt: now,
      });
    });
  }

  return { elements, connectors };
}

function buildKanbanProject(ctx: BoardTemplateContext) {
  const now = Date.now();
  const urgentLeads = ctx.leads
    .filter((l) => {
      if (isTerminalStage(l.stage)) return false;
      const t = getActionTiming(l.next, now);
      return t === 'overdue' || t === 'today';
    })
    .slice(0, 3);
  const newLeads = ctx.leads
    .filter((l) => l.stage === 'Novo lead' || l.stage === 'Contactado')
    .slice(0, 3);

  const elements: BoardElement[] = [
    {
      id: makeId('kb'),
      type: 'kanban',
      x: 60,
      y: 70,
      width: 980,
      height: 500,
      title: `Quadro Kanban — Execução ${ctx.orgName}`,
      content: 'Arraste ou adicione cartões por etapa e converta para tarefas ou oportunidades no CRM.',
      color: '#FFFFFF',
      textColor: '#2D1A0E',
      zIndex: 2,
      meta: {
        columns: [
          {
            id: 'col-todo',
            title: 'A fazer',
            color: '#BAE6FD',
            cards:
              newLeads.length > 0
                ? newLeads.map((l) => ({
                    id: makeId('card'),
                    title: `Contactar ${l.name}`,
                    tag: l.stage,
                    crmLeadId: l.id,
                    value: l.estimatedValue,
                  }))
                : [
                    { id: makeId('card'), title: 'Mapear público-alvo da campanha', tag: 'Planeamento' },
                    { id: makeId('card'), title: 'Atualizar guião de abordagem WhatsApp', tag: 'Vendas' },
                  ],
          },
          {
            id: 'col-doing',
            title: 'Em curso',
            color: '#FDE68A',
            cards:
              urgentLeads.length > 0
                ? urgentLeads.map((l) => ({
                    id: makeId('card'),
                    title: l.next?.label || `Acompanhar ${l.name}`,
                    tag: 'Prioridade',
                    crmLeadId: l.id,
                  }))
                : [{ id: makeId('card'), title: 'Revisão de propostas em aberto', tag: 'Comercial' }],
          },
          {
            id: 'col-review',
            title: 'Em revisão',
            color: '#FED7AA',
            cards: [{ id: makeId('card'), title: 'Validar metas mensais por filial', tag: 'Gestão' }],
          },
          {
            id: 'col-done',
            title: 'Concluído',
            color: '#BBF7D0',
            cards: [{ id: makeId('card'), title: 'Configuração inicial do ABIZMAR BRAIN', tag: 'Sistema' }],
          },
        ],
      },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
  ];

  return { elements, connectors: [] };
}

function buildBusinessPlan(ctx: BoardTemplateContext) {
  const now = Date.now();
  const frameId = makeId('fr');
  const tableId = makeId('tbl');

  const elements: BoardElement[] = [
    {
      id: frameId,
      type: 'frame',
      x: 40,
      y: 40,
      width: 1080,
      height: 620,
      title: `Plano de Negócios Visual — ${ctx.orgName}`,
      content: 'Visão estratégica executiva editável',
      color: '#F5EFE6',
      textColor: '#6A381F',
      zIndex: 0,
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('bp'),
      type: 'sticky',
      x: 70,
      y: 110,
      width: 240,
      height: 210,
      title: 'Proposta de Valor',
      content: 'Que problema prioritário resolvemos e porque o cliente escolhe a nossa empresa?',
      color: '#FFFFB3',
      textColor: '#3D2212',
      zIndex: 2,
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('bp'),
      type: 'sticky',
      x: 330,
      y: 110,
      width: 240,
      height: 210,
      title: 'Segmentos de Clientes',
      content: 'Perfis ideais, decisores, localização e capacidade de investimento.',
      color: '#BAE6FD',
      textColor: '#0C4A6E',
      zIndex: 2,
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('bp'),
      type: 'sticky',
      x: 590,
      y: 110,
      width: 240,
      height: 210,
      title: 'Canais & Vendas',
      content:
        ctx.settings.sources.length > 0
          ? ctx.settings.sources.map((s) => `• ${s}`).join('\n')
          : '• WhatsApp Business\n• Telefone / Visitas\n• Referências',
      color: '#BBF7D0',
      textColor: '#14532D',
      zIndex: 2,
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('bp'),
      type: 'sticky',
      x: 850,
      y: 110,
      width: 240,
      height: 210,
      title: 'Fontes de Receita',
      content:
        ctx.settings.products.length > 0
          ? ctx.settings.products.map((p) => `• ${p}`).join('\n')
          : '• Venda direta\n• Planos recorrentes\n• Serviços adicionais',
      color: '#FDE68A',
      textColor: '#451A03',
      zIndex: 2,
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: tableId,
      type: 'table',
      x: 70,
      y: 350,
      width: 1020,
      height: 280,
      title: 'Estrutura de Indicadores & Execução',
      content: 'Duplo clique em qualquer célula para editar.',
      color: '#FFFFFF',
      textColor: '#2D1A0E',
      zIndex: 2,
      meta: {
        headers: ['Pilar', 'Objetivo', 'Responsável', 'Prazo', 'Estado'],
        rows: [
          ['Aquisição', 'Aumentar leads qualificados', ctx.userName, 'Mês atual', 'Em curso'],
          ['Conversão', 'Recuperar contactos sem resposta', 'Equipa Comercial', '15 dias', 'Planeado'],
          ['Retenção', 'Pós-venda e renovações', 'Atendimento', 'Trimestre', 'Planeado'],
        ],
      },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
  ];

  return { elements, connectors: [] };
}

function buildTimelineCampaign(ctx: BoardTemplateContext) {
  const now = Date.now();
  const elements: BoardElement[] = [
    {
      id: makeId('tl'),
      type: 'timeline',
      x: 70,
      y: 90,
      width: 920,
      height: 330,
      title: `Cronograma de Projeto — ${ctx.orgName}`,
      content: 'Planeamento de fases, responsáveis e percentagem de conclusão.',
      color: '#FFFFFF',
      textColor: '#2D1A0E',
      zIndex: 2,
      meta: {
        periodLabel: 'Ciclo de 4 Semanas',
        milestones: [
          { id: makeId('ms'), title: 'Diagnóstico & Segmentação', owner: ctx.userName, startPct: 0, durationPct: 26, progress: 80, color: '#6A381F' },
          { id: makeId('ms'), title: 'Preparação de Oferta & Copy', owner: 'Marketing', startPct: 20, durationPct: 28, progress: 45, color: '#0284C7' },
          { id: makeId('ms'), title: 'Execução WhatsApp / Chamadas', owner: 'Comercial', startPct: 42, durationPct: 36, progress: 15, color: '#16A34A' },
          { id: makeId('ms'), title: 'Análise & Otimização Final', owner: 'Direção', startPct: 74, durationPct: 26, progress: 0, color: '#D97706' },
        ],
      },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('gl'),
      type: 'goal',
      x: 70,
      y: 455,
      width: 280,
      height: 135,
      title: 'Meta da Campanha',
      content: 'Converter esta meta visual diretamente em meta comercial real no CRM.',
      color: '#FFFFB3',
      textColor: '#3D2212',
      zIndex: 3,
      meta: {
        goalKind: 'commercial',
        currencyCode: ctx.settings.currencySymbol === '€' ? 'EUR' : ctx.settings.currencySymbol === '$' ? 'USD' : 'AOA',
        periodicity: 'monthly',
        targetAmount: 0,
      },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
    {
      id: makeId('st'),
      type: 'sticky',
      x: 390,
      y: 455,
      width: 290,
      height: 135,
      title: 'Próximo Passo Imediato',
      content: 'Definir lista de leads prioritários e ativar cadência de follow-up no CRM.',
      color: '#BBF7D0',
      textColor: '#14532D',
      zIndex: 3,
      meta: { tag: 'Ação' },
      updatedAt: now,
      updatedBy: ctx.userId,
    },
  ];

  return { elements, connectors: [] };
}

export const BOARD_TEMPLATES: BoardTemplateDefinition[] = [
  {
    id: 'mindmap_strategy',
    title: 'Mapa Mental — Estratégia Comercial',
    category: 'Estratégia',
    description: 'Centraliza produtos, canais, filiais e meta trimestral usando os dados reais da organização.',
    elementCountLabel: '5 blocos · 4 ligações',
    build: buildMindmapStrategy,
  },
  {
    id: 'flowchart_support',
    title: 'Fluxograma — Atendimento ao Cliente',
    category: 'Processos',
    description: 'Fluxo de entrada de leads, triagem IA, decisão, handoff humano e agendamento.',
    elementCountLabel: '6 blocos · 4 ligações',
    build: buildFlowchartSupport,
  },
  {
    id: 'org_chart',
    title: 'Organograma Empresarial',
    category: 'Gestão',
    description: 'Constrói a hierarquia real com empresa, departamentos, filiais e equipas do CRM.',
    elementCountLabel: 'Dinâmico (estrutura real)',
    build: buildOrgChart,
  },
  {
    id: 'kanban_project',
    title: 'Quadro Kanban — Execução & Leads',
    category: 'Vendas',
    description: 'Colunas interativas preenchidas com oportunidades prioritárias reais do funil.',
    elementCountLabel: '4 colunas editáveis',
    build: buildKanbanProject,
  },
  {
    id: 'business_plan',
    title: 'Plano de Negócios Visual',
    category: 'Planeamento',
    description: 'Canvas estratégico com proposta de valor, segmentos, canais, receita e tabela de KPIs.',
    elementCountLabel: '6 blocos + tabela',
    build: buildBusinessPlan,
  },
  {
    id: 'timeline_campaign',
    title: 'Timeline — Campanha & Projeto',
    category: 'Marketing',
    description: 'Cronograma visual com fases, responsáveis, progresso % e meta comercial convertível.',
    elementCountLabel: 'Timeline + meta + nota',
    build: buildTimelineCampaign,
  },
];
