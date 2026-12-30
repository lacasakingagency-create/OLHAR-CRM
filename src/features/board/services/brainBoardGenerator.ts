import { supabase } from '../../../lib/supabase';
import {
  BOARD_TEMPLATES,
  type BoardTemplateContext,
} from '../data/boardTemplates';
import type {
  BoardConnector,
  BoardElement,
} from '../types/board';

export interface BrainBoardGenerationResult {
  ok: boolean;
  source: 'ai' | 'org_data';
  providerOrigin?: string;
  boardTitle: string;
  summary: string;
  elements: BoardElement[];
  connectors: BoardConnector[];
  notice?: string;
}

function buildCompactContextSummary(ctx: BoardTemplateContext): string {
  const branches = ctx.enterpriseStructure.branches.map((b) => b.name).join(', ');
  const depts = ctx.enterpriseStructure.departments.map((d) => d.name).join(', ');
  const teams = ctx.enterpriseStructure.teams.map((t) => t.name).join(', ');
  const products = ctx.settings.products.slice(0, 8).join(', ');
  const sources = ctx.settings.sources.slice(0, 8).join(', ');
  const recentLeads = ctx.leads
    .slice(0, 8)
    .map((l) => `${l.name} (${l.stage})`)
    .join('; ');

  return [
    `Organização: ${ctx.orgName}`,
    `Utilizador: ${ctx.userName}`,
    `Moeda: ${ctx.settings.currencySymbol}`,
    `Empresas: ${ctx.enterpriseStructure.companies.length} | Filiais: ${branches || 'nenhuma'}`,
    `Departamentos: ${depts || 'nenhum'}`,
    `Equipas: ${teams || 'nenhuma'}`,
    `Produtos: ${products || 'não definidos'}`,
    `Canais/Origens: ${sources || 'não definidos'}`,
    `Leads totais: ${ctx.leads.length} | Recentes: ${recentLeads || 'nenhum'}`,
  ].join('\n');
}

function buildStructuredFromPrompt(
  prompt: string,
  ctx: BoardTemplateContext,
): { boardTitle: string; summary: string; elements: BoardElement[]; connectors: BoardConnector[] } {
  const p = prompt.toLowerCase();
  const findTpl = (id: string) => BOARD_TEMPLATES.find((t) => t.id === id)!;

  if (p.includes('organograma') || p.includes('departamento') || p.includes('equipa')) {
    const out = findTpl('org_chart').build(ctx);
    return {
      boardTitle: `Organograma — ${ctx.orgName}`,
      summary: 'Organograma gerado diretamente com a estrutura real de empresas, departamentos, filiais e equipas.',
      ...out,
    };
  }

  if (p.includes('fluxograma') || p.includes('atendimento') || p.includes('processo')) {
    const out = findTpl('flowchart_support').build(ctx);
    return {
      boardTitle: `Fluxograma — ${ctx.orgName}`,
      summary: 'Fluxograma operacional estruturado com triagem IA, decisão e handoff humano.',
      ...out,
    };
  }

  if (p.includes('kanban') || p.includes('projeto') || p.includes('etapa')) {
    const out = findTpl('kanban_project').build(ctx);
    return {
      boardTitle: `Kanban — ${prompt.slice(0, 40)}`,
      summary: 'Quadro Kanban criado com cartões editáveis e oportunidades reais do funil.',
      ...out,
    };
  }

  if (p.includes('plano de neg') || p.includes('business') || p.includes('canvas')) {
    const out = findTpl('business_plan').build(ctx);
    return {
      boardTitle: `Plano de Negócios — ${ctx.orgName}`,
      summary: 'Plano de negócios visual estruturado com canais, produtos e tabela de indicadores.',
      ...out,
    };
  }

  if (p.includes('timeline') || p.includes('cronograma') || p.includes('campanha') || p.includes('prazo')) {
    const out = findTpl('timeline_campaign').build(ctx);
    return {
      boardTitle: `Timeline — ${prompt.slice(0, 40)}`,
      summary: 'Cronograma visual criado com fases, responsáveis e meta comercial associada.',
      ...out,
    };
  }

  if (p.includes('reunião') || p.includes('reuniao') || p.includes('tarefa') || p.includes('lista')) {
    const now = Date.now();
    const lines = prompt
      .split(/[\n;•]+/)
      .map((s) => s.replace(/^[-*\d.)\s]+/, '').trim())
      .filter((s) => s.length >= 4)
      .slice(0, 6);
    const items =
      lines.length >= 2
        ? lines
        : [
            'Rever leads sem resposta e atribuir responsável',
            'Validar propostas comerciais em aberto',
            'Confirmar follow-ups agendados para hoje',
            'Atualizar metas comerciais por filial',
          ];

    const colors = ['#FFFFB3', '#FDE68A', '#BBF7D0', '#BAE6FD', '#FED7AA', '#F5EFE6'];
    const headerId = `txt-${now.toString(36)}`;
    const elements: BoardElement[] = [
      {
        id: headerId,
        type: 'text',
        x: 70,
        y: 50,
        width: 520,
        height: 68,
        title: 'Lista Visual de Tarefas',
        content: `Gerado a partir do pedido · ${new Date(now).toLocaleDateString('pt-PT')}`,
        color: '#6A381F',
        textColor: '#FFFFB3',
        zIndex: 2,
        updatedAt: now,
        updatedBy: ctx.userId,
      },
      ...items.map((item, idx) => ({
        id: `task-st-${now.toString(36)}-${idx}`,
        type: 'sticky' as const,
        x: 70 + (idx % 3) * 265,
        y: 150 + Math.floor(idx / 3) * 180,
        width: 240,
        height: 150,
        title: `Tarefa ${idx + 1}`,
        content: item,
        color: colors[idx % colors.length],
        textColor: '#2D1A0E',
        zIndex: 3,
        meta: { tag: 'Converter → Tarefa CRM', assignee: ctx.userName },
        updatedAt: now,
        updatedBy: ctx.userId,
      })),
    ];

    return {
      boardTitle: `Tarefas — ${ctx.orgName}`,
      summary: `${items.length} post-its de tarefa prontos para editar ou converter em atividades reais no CRM.`,
      elements,
      connectors: [],
    };
  }

  const out = findTpl('mindmap_strategy').build(ctx);
  return {
    boardTitle: `Mapa Mental — ${prompt.slice(0, 42)}`,
    summary: 'Mapa mental estruturado com os dados reais da organização, produtos, canais e filiais.',
    ...out,
  };
}

export async function generateBoardWithBrain(params: {
  prompt: string;
  organizationId: string;
  context: BoardTemplateContext;
}): Promise<BrainBoardGenerationResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    } catch {
      // proceed without bearer if unavailable
    }
  }

  try {
    const res = await fetch('/api/boards/action', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        action: 'generate_diagram',
        organizationId: params.organizationId,
        userId: params.context.userId,
        prompt: params.prompt,
        orgName: params.context.orgName,
        currencySymbol: params.context.settings.currencySymbol,
        contextSummary: buildCompactContextSummary(params.context),
      }),
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (res.ok && parsed && Array.isArray(parsed.elements) && parsed.elements.length > 0) {
      return {
        ok: true,
        source: 'ai',
        providerOrigin: String(parsed.providerOrigin || 'server-ai'),
        boardTitle: String(parsed.boardTitle || params.prompt.slice(0, 48)),
        summary: String(parsed.summary || 'Estrutura gerada pelo ABIZMAR BRAIN.'),
        elements: parsed.elements as BoardElement[],
        connectors: (Array.isArray(parsed.connectors) ? parsed.connectors : []) as BoardConnector[],
      };
    }

    // Transparent fallback to structured organization-data layout
    const localOut = buildStructuredFromPrompt(params.prompt, params.context);
    const serverReason =
      parsed && typeof parsed.error === 'string'
        ? parsed.error
        : `Servidor HTTP ${res.status}`;
    return {
      ok: true,
      source: 'org_data',
      ...localOut,
      notice: `Gerado com os dados reais da organização (${serverReason}).`,
    };
  } catch {
    const localOut = buildStructuredFromPrompt(params.prompt, params.context);
    return {
      ok: true,
      source: 'org_data',
      ...localOut,
      notice: 'Sem resposta do motor IA externo — estrutura gerada com os dados reais da organização.',
    };
  }
}
