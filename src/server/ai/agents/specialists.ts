import type {
  AgentDefinition,
  AgentId,
  AgentInternalResponse,
  AiLanguage,
  ChatAttachment,
  ExecutionMode,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
  LivePlatformSnapshot,
} from '../../../features/ai/types/ai.js';
import { AiModelProvider } from '../../providers/aiProvider.js';

export interface SpecialistExecutionContext {
  orgContext: IsolatedOrgContext;
  leads: IsolatedLeadRecord[];
  marketingMetrics: IsolatedMarketingMetric[];
  financeRecords: IsolatedFinanceRecord[];
  focusedLead: IsolatedLeadRecord | null;
  platformSnapshot?: LivePlatformSnapshot | null;
  history: { role: 'user' | 'assistant'; content: string }[];
  mode: ExecutionMode;
  language?: AiLanguage;
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  attachments?: ChatAttachment[];
}

const KNOWN_DATABASE_TABLES = [
  'public.leads (id, user_id, organization_id, name, contact, phone, email, product, stage, source, estimated_value, general_notes, next_t, next_label, next_topic, created_at, updated_at)',
  'public.lead_events (id, lead_id, user_id, organization_id, t, type, res, note, appt)',
  'public.crm_settings (user_id, organization_id, seller_name, whatsapp_template, currency_symbol, products, sources, theme)',
  'public.client_contacts (id, organization_id, lead_id, user_id, name, phone, email, role, created_at)',
  'public.organizations & public.organization_members (multi-tenant RBAC: owner, admin, manager, agent, viewer)',
  'public.ai_agents, public.ai_agent_assignments, public.ai_conversations, public.ai_messages, public.ai_agent_runs, public.ai_execution_policies, public.ai_audit_logs',
];

function buildPlatformAndDatabaseBlock(ctx: SpecialistExecutionContext): string {
  const { leads, orgContext, platformSnapshot, focusedLead } = ctx;
  const currency = platformSnapshot?.crmSettings?.currencySymbol || 'Kz';
  const lines: string[] = [];

  lines.push(
    `Utilizador ativo: ${orgContext.userName} (ID: ${orgContext.userId}, Papel: ${orgContext.role}) | Workspace: ${orgContext.organizationName}`,
  );
  if (platformSnapshot) {
    lines.push(`Secção atualmente aberta no ecrã: ${platformSnapshot.activeSection}`);
    lines.push(
      `Estado da Base de Dados: ${
        platformSnapshot.database.storageMode === 'supabase-postgres'
          ? 'Supabase PostgreSQL conectado em tempo real'
          : 'Base de Dados Local + Sincronização em Tempo Real com Servidor (Supabase ainda não ligado via variáveis de ambiente)'
      }`,
    );
    lines.push(
      `Definições do CRM: Vendedor="${platformSnapshot.crmSettings.sellerName}", Moeda="${currency}", Tema="${platformSnapshot.crmSettings.theme}", Produtos=[${platformSnapshot.crmSettings.products.join(', ')}], Origens=[${platformSnapshot.crmSettings.sources.join(', ')}]`,
    );
    lines.push(
      `Secção FUNIL: ${platformSnapshot.funilSummary.totalLeads} leads | Pipeline ativo: ${platformSnapshot.funilSummary.activePipelineValue} ${currency} | Ganhos: ${platformSnapshot.funilSummary.wonValue} ${currency} | Por etapa: ${Object.entries(
        platformSnapshot.funilSummary.byStage,
      )
        .map(([st, info]) => `${st}: ${info.count} (${info.value} ${currency})`)
        .join(', ')}`,
    );
    lines.push(
      `Secção HOJE: ${platformSnapshot.hojeSummary.overdueCount} atrasos, ${platformSnapshot.hojeSummary.dueTodayCount} para hoje, ${platformSnapshot.hojeSummary.firstTouchCount} por contactar, ${platformSnapshot.hojeSummary.stalledCount} parados >=5d, ${platformSnapshot.hojeSummary.upcomingCount} próximos | Urgentes: ${platformSnapshot.hojeSummary.urgentLeadNames.join(', ') || 'nenhum'}`,
    );

    if (platformSnapshot.agendaEntries.length > 0) {
      lines.push('Secção AGENDA (marcações agendadas):');
      for (const ag of platformSnapshot.agendaEntries.slice(0, 20)) {
        lines.push(
          `  - ${ag.dateTimeFormatted} | ${ag.leadName} (${ag.title}) [${ag.status}] | O que será tratado: ${ag.whatWillBeTreated || '—'} | O que se falou antes: ${ag.whatWasSpoken.join(' / ') || 'sem notas'}`,
        );
      }
    } else {
      lines.push('Secção AGENDA: Nenhuma marcação registada.');
    }
  } else {
    lines.push(
      'Secções da plataforma The One: Funil (Kanban por etapas), Hoje (prioridades e atrasos), Agenda (marcações data/hora e histórico), Lista (tabela de leads e contactos), Definições (vendedor, produtos, origens, moeda, tema, template WhatsApp) e The One AI (9 agentes).',
    );
  }

  lines.push(`Tabelas da arquitetura de Base de Dados (${KNOWN_DATABASE_TABLES.length} blocos):`);
  for (const tbl of KNOWN_DATABASE_TABLES) {
    lines.push(`  - ${tbl}`);
  }

  if (leads.length > 0) {
    lines.push(`Secção LISTA / Leads reais no sistema (${leads.length} registos):`);
    for (const l of leads.slice(0, 30)) {
      const extraContacts =
        l.contacts && l.contacts.length > 0
          ? ` | Contactos salvos: ${l.contacts.map((c) => `${c.name} (${c.phone}${c.role ? `, ${c.role}` : ''}, ${c.preferredChannel})`).join(', ')}`
          : '';
      const recentNotes = l.events
        .slice(-3)
        .map((e) => `${new Date(e.t).toLocaleString('pt-PT')} ${e.type}/${e.res}: ${e.note || 'sem nota'}`)
        .join(' || ');
      lines.push(
        `  - ${l.name} | Etapa: ${l.stage} | Produto: ${l.product} | Origem: ${l.source} | Valor: ${l.estimatedValue ?? 0} ${currency} | Resp.: ${l.contact || '—'} (${l.phone || '—'}${l.email ? `, ${l.email}` : ''})${extraContacts} | Notas gerais: ${l.generalNotes || '—'} | Próxima ação: ${l.nextActionLabel || '—'}${l.nextActionAt ? ` em ${new Date(l.nextActionAt).toLocaleString('pt-PT')}` : ''} | Eventos (${l.events.length}): ${recentNotes || 'nenhum'}`,
      );
    }
  } else {
    lines.push('Secção LISTA: Sem leads registados.');
  }

  if (focusedLead) {
    lines.push(
      `LEAD EM FOCO SELECIONADO PELO UTILIZADOR: ${focusedLead.name} (${focusedLead.stage}, ${focusedLead.product}, ${focusedLead.estimatedValue ?? 0} ${currency})`,
    );
  }

  return lines.join('\n');
}

function buildDomainSummary(
  agentId: AgentId,
  ctx: SpecialistExecutionContext,
): { summaryText: string; dataUsed: string[]; limitations: string[] } {
  const { leads, marketingMetrics, financeRecords, focusedLead, orgContext, platformSnapshot } =
    ctx;
  const dataUsed: string[] = [];
  const limitations: string[] = [];
  const fullContext = buildPlatformAndDatabaseBlock(ctx);

  if (focusedLead) {
    dataUsed.push(`Lead em foco: ${focusedLead.name} (${focusedLead.stage})`);
  }
  if (platformSnapshot) {
    dataUsed.push(
      `Plataforma em tempo real (Funil, Hoje, ${platformSnapshot.agendaEntries.length} marcações na Agenda, Lista, Definições, DB ${platformSnapshot.database.storageMode})`,
    );
  }

  switch (agentId) {
    case 'olhar-sales': {
      const active = leads.filter(
        (l) => l.stage !== 'Ganho' && l.stage !== 'Perdido',
      );
      const lost = leads.filter((l) => l.stage === 'Perdido');
      if (leads.length === 0) {
        limitations.push('Sem leads registados nesta organização.');
      } else {
        dataUsed.push(`${leads.length} leads no funil (${active.length} ativos, ${lost.length} perdidos)`);
      }
      return {
        summaryText: `${fullContext}\n\nFoco Vendas: Leads ativos=${active.length}, Perdidos=${lost.length}.`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-marketing': {
      if (marketingMetrics.length === 0) {
        limitations.push(
          'Não existem métricas externas de anúncios/investimento registadas; análise baseada nas origens reais dos leads no CRM.',
        );
      } else {
        dataUsed.push(`${marketingMetrics.length} campanhas de marketing`);
      }
      if (leads.length > 0) {
        const sources = leads.reduce<Record<string, number>>((acc, l) => {
          acc[l.source] = (acc[l.source] || 0) + 1;
          return acc;
        }, {});
        dataUsed.push(
          `Origens CRM: ${Object.entries(sources)
            .map(([k, v]) => `${k} (${v})`)
            .join(', ')}`,
        );
      }
      const mktBlock =
        marketingMetrics.length > 0
          ? marketingMetrics
              .map(
                (m) =>
                  `${m.campaignName} (${m.channel}): ${m.leadsGenerated} leads, ${m.conversions} conversões, investimento ${m.spend} (${m.periodLabel})`,
              )
              .join('\n')
          : 'Nenhuma métrica de campanha paga externa registada; origens dos leads disponíveis acima.';
      return {
        summaryText: `${fullContext}\n\nFoco Marketing:\n${mktBlock}`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-support': {
      const totalEvents = leads.reduce((sum, l) => sum + l.events.length, 0);
      if (totalEvents === 0) {
        limitations.push('Sem histórico de interações registado nos leads.');
      } else {
        dataUsed.push(`${totalEvents} registos de atendimento/contacto e notas`);
      }
      limitations.push('Modo preparação: o envio automático por WhatsApp/Email/Chamada não é disparado automaticamente.');
      return {
        summaryText: `${fullContext}\n\nFoco Atendimento: ${totalEvents} interações registadas.`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-finance': {
      const won = leads.filter((l) => l.stage === 'Ganho');
      const closed = leads.filter(
        (l) => l.stage === 'Ganho' || l.stage === 'Perdido',
      );
      if (financeRecords.length === 0 && leads.length === 0) {
        limitations.push('Não existem registos financeiros nem negócios fechados nesta organização.');
      } else {
        if (financeRecords.length > 0) {
          dataUsed.push(`${financeRecords.length} indicadores financeiros do CRM`);
        }
        if (leads.length > 0) {
          dataUsed.push(`${won.length} negócios ganhos / ${closed.length} encerrados`);
        }
      }
      const finBlock =
        financeRecords.length > 0
          ? financeRecords
              .map((f) => `${f.label} [${f.type}]: ${f.amount} ${f.currency} (${f.periodLabel})`)
              .join('\n')
          : 'Sem registos financeiros derivados.';
      return {
        summaryText: `${fullContext}\n\nFoco Financeiro:\n${finBlock}`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-intelligence': {
      if (leads.length === 0) {
        limitations.push('Base de dados CRM sem leads registados para análise estatística.');
      } else {
        dataUsed.push(
          `${leads.length} leads, ${marketingMetrics.length} métricas de marketing, ${financeRecords.length} registos financeiros`,
        );
      }
      return {
        summaryText: fullContext,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-management': {
      const now = Date.now();
      const overdue = leads.filter(
        (l) =>
          l.stage !== 'Ganho' &&
          l.stage !== 'Perdido' &&
          l.nextActionAt &&
          l.nextActionAt < now,
      );
      if (leads.length === 0) {
        limitations.push('Sem tarefas ou follow-ups agendados para avaliar atrasos.');
      } else {
        dataUsed.push(`${overdue.length} follow-ups em atraso de ${leads.length} leads`);
      }
      return {
        summaryText: `${fullContext}\n\nFoco Gestão (${orgContext.role}): Atrasos atuais=${overdue.map((l) => `${l.name} (${l.nextActionLabel || 'follow-up'})`).join(', ') || 'nenhum'}.`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-prospecting': {
      if (leads.length === 0) {
        limitations.push('Sem leads para classificar ou gerar cadências personalizadas.');
      } else {
        dataUsed.push(`${leads.length} leads disponíveis para qualificação/abordagem`);
      }
      limitations.push('Pesquisas externas e disparos automáticos estão desativados.');
      return {
        summaryText: fullContext,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-automation': {
      dataUsed.push('Política ativa: modo autónomo desativado, apenas blueprint/dry-run');
      limitations.push('Execução autónoma de workflows externos desativada nesta fase.');
      return {
        summaryText: fullContext,
        dataUsed,
        limitations,
      };
    }

    default:
      return {
        summaryText: fullContext,
        dataUsed,
        limitations,
      };
  }
}

function buildDeterministicSpecialistResponse(
  agent: AgentDefinition,
  userMessage: string,
  ctx: SpecialistExecutionContext,
  limitations: string[],
): string {
  const { leads, marketingMetrics, financeRecords, focusedLead, orgContext, language, platformSnapshot } = ctx;
  const currency = platformSnapshot?.crmSettings?.currencySymbol || 'Kz';
  const now = Date.now();
  const isEnglish = language === 'en-US' || language === 'en-GB';
  const isUk = language === 'en-GB';

  if (agent.id === 'olhar-sales') {
    const active = leads.filter((l) => l.stage !== 'Ganho' && l.stage !== 'Perdido');
    if (active.length === 0 && leads.length === 0) {
      return isEnglish
        ? `No leads found in "${orgContext.organizationName}". Please add at least one lead before requesting sales ${isUk ? 'prioritisation' : 'prioritization'}.`
        : `Não encontrei leads na organização "${orgContext.organizationName}". Cadastre pelo menos um lead antes de solicitar priorização comercial ou guiões específicos.`;
    }
    const ordered = [...active].sort(
      (a, b) => (b.estimatedValue || 0) - (a.estimatedValue || 0),
    );
    const top = focusedLead || ordered[0];
    const lost = leads.filter((l) => l.stage === 'Perdido');
    if (isEnglish) {
      return [
        `Sales pipeline analysis (${orgContext.organizationName}):`,
        top
          ? `- Priority lead: ${top.name} (Stage: ${top.stage}, Product: ${top.product}, Value: ${top.estimatedValue ?? 0} ${currency}).`
          : '- No active leads in pipeline.',
        `- Active opportunities: ${active.length} | Lost deals reviewed: ${lost.length}.`,
        top
          ? `- Recommended next step: address objections for "${top.name}" and confirm decision date for ${top.product}.`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    return [
      `Análise comercial (${orgContext.organizationName}):`,
      top
        ? `- Lead prioritário: ${top.name} (Etapa: ${top.stage}, Produto: ${top.product}, Valor: ${top.estimatedValue ?? 0} ${currency}).`
        : '- Sem leads ativos no funil.',
      `- Oportunidades ativas: ${active.length} | Perdidas analisadas: ${lost.length}.`,
      top
        ? `- Próximo passo recomendado: validar objeções de "${top.name}" e confirmar data de decisão com foco em ${top.product}.`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (agent.id === 'olhar-marketing') {
    if (marketingMetrics.length === 0) {
      return isEnglish
        ? `Verified data gap: no marketing campaign or ad metrics are recorded in "${orgContext.organizationName}". No conversion rates or spend figures were fabricated; log campaigns first for quantitative analysis.`
        : `Ausência de dados verificada: não existem métricas de campanhas ou anúncios registadas em "${orgContext.organizationName}". Não inventei taxas de conversão ou investimento; registe campanhas primeiro para obter análise quantitativa.`;
    }
    const lines = marketingMetrics.map((m) => {
      const convRate =
        m.leadsGenerated > 0
          ? Math.round((m.conversions / m.leadsGenerated) * 100)
          : 0;
      const cpl = m.leadsGenerated > 0 ? Math.round(m.spend / m.leadsGenerated) : 0;
      return isEnglish
        ? `- ${m.campaignName} (${m.channel}): ${m.leadsGenerated} leads, ${m.conversions} conversions (${convRate}%), CPL ${cpl} Kz.`
        : `- ${m.campaignName} (${m.channel}): ${m.leadsGenerated} leads, ${m.conversions} conversões (${convRate}%), CPL ${cpl} Kz.`;
    });
    return [
      isEnglish
        ? `Acquisition performance (${orgContext.organizationName}):`
        : `Desempenho de aquisição (${orgContext.organizationName}):`,
      ...lines,
    ].join('\n');
  }

  if (agent.id === 'olhar-support') {
    const target = focusedLead || leads[0];
    if (!target) {
      return isEnglish
        ? `No clients available in "${orgContext.organizationName}" to contextualise support. Please describe the client scenario if you need a generic script.`
        : `Sem clientes disponíveis em "${orgContext.organizationName}" para contextualizar o atendimento. Posso preparar um guião genérico se indicar o cenário do cliente.`;
    }
    if (isEnglish) {
      return [
        `Support draft prepared (not sent automatically):`,
        `- Client: ${target.name} (${target.contact || 'Primary contact'})`,
        `- Priority: ${target.nextActionAt && target.nextActionAt < now ? 'High (overdue follow-up)' : 'Normal'}`,
        `- Suggested reply: "Hello ${target.contact || target.name + ' team'}, following up on your interest in ${target.product}. What time works best to review next steps?"`,
      ].join('\n');
    }
    return [
      `Rascunho de atendimento preparado (não enviado automaticamente):`,
      `- Cliente: ${target.name} (${target.contact || 'Contacto principal'})`,
      `- Prioridade: ${target.nextActionAt && target.nextActionAt < now ? 'Alta (follow-up em atraso)' : 'Normal'}`,
      `- Mensagem sugerida: "Olá ${target.contact || 'equipa da ' + target.name}, damos seguimento ao vosso interesse em ${target.product}. Que horário prefere para esclarecermos os próximos passos?"`,
    ].join('\n');
  }

  if (agent.id === 'olhar-finance') {
    if (financeRecords.length === 0 && leads.length === 0) {
      return isEnglish
        ? `Financial data unavailable in "${orgContext.organizationName}": there are no revenue, expense, or closed-deal records to compute metrics without assumptions.`
        : `Dados financeiros indisponíveis em "${orgContext.organizationName}": não há registos de receita, despesa ou negócios fechados para calcular indicadores sem suposições.`;
    }
    const won = leads.filter((l) => l.stage === 'Ganho');
    const closed = leads.filter((l) => l.stage === 'Ganho' || l.stage === 'Perdido');
    const convRate = closed.length > 0 ? Math.round((won.length / closed.length) * 100) : 0;
    const avgTicket =
      won.length > 0
        ? Math.round(
            won.reduce((s, l) => s + (l.estimatedValue || 0), 0) / won.length,
          )
        : 0;
    const rev = financeRecords
      .filter((r) => r.type === 'revenue')
      .reduce((s, r) => s + r.amount, 0);
    const forecast = financeRecords
      .filter((r) => r.type === 'forecast')
      .reduce((s, r) => s + r.amount, 0);
    const expenses = financeRecords
      .filter((r) => r.type === 'expense')
      .reduce((s, r) => s + r.amount, 0);
    if (isEnglish) {
      return [
        `Financial indicators (${orgContext.organizationName}):`,
        `- Confirmed revenue: ${rev} Kz | Active forecast: ${forecast} Kz | Recorded expenses: ${expenses} Kz.`,
        `- Closed-deal win rate: ${convRate}% (${won.length}/${closed.length}) | Average won deal size: ${avgTicket} Kz.`,
        limitations.length ? `- Notes: ${limitations.join(' ')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    return [
      `Indicadores financeiros (${orgContext.organizationName}):`,
      `- Faturamento confirmado: ${rev} Kz | Previsão ativa: ${forecast} Kz | Despesas registadas: ${expenses} Kz.`,
      `- Taxa de conversão em fechados: ${convRate}% (${won.length}/${closed.length}) | Ticket médio ganho: ${avgTicket} Kz.`,
      limitations.length ? `- Limitações: ${limitations.join(' ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (agent.id === 'olhar-intelligence') {
    if (leads.length === 0) {
      return isEnglish
        ? `Insufficient data volume in "${orgContext.organizationName}" to identify commercial patterns or anomalies.`
        : `Sem volume de dados suficiente em "${orgContext.organizationName}" para identificar padrões ou anomalias comerciais.`;
    }
    const noEvents = leads.filter((l) => l.events.length === 0).length;
    const activeVal = leads
      .filter((l) => l.stage !== 'Ganho' && l.stage !== 'Perdido')
      .reduce((s, l) => s + (l.estimatedValue || 0), 0);
    if (isEnglish) {
      return [
        `Strategic CRM ${isUk ? 'overview' : 'readout'} (${orgContext.organizationName}):`,
        `- ${isUk ? 'Analysed' : 'Analyzed'} base: ${leads.length} leads | Active pipeline value: ${activeVal} Kz.`,
        `- Anomaly detected: ${noEvents} lead(s) still have no logged contact events in history.`,
      ].join('\n');
    }
    return [
      `Leitura estratégica do CRM (${orgContext.organizationName}):`,
      `- Base analisada: ${leads.length} leads | Valor potencial ativo: ${activeVal} Kz.`,
      `- Anomalia detetada: ${noEvents} lead(s) ainda sem qualquer contacto registado no histórico.`,
    ].join('\n');
  }

  if (agent.id === 'olhar-management') {
    const overdue = leads.filter(
      (l) =>
        l.stage !== 'Ganho' &&
        l.stage !== 'Perdido' &&
        l.nextActionAt &&
        l.nextActionAt < now,
    );
    if (isEnglish) {
      return [
        `Operational management summary (Role: ${orgContext.role}):`,
        `- Overdue items identified: ${overdue.length} overdue follow-up(s).`,
        overdue.length > 0
          ? `- Immediate priority: ${overdue.map((l) => l.name).join(', ')}.`
          : '- No critical overdue follow-ups at the moment.',
        `- Request reviewed: "${userMessage.slice(0, 120)}".`,
      ].join('\n');
    }
    return [
      `Resumo operacional de gestão (Papel: ${orgContext.role}):`,
      `- Atrasos identificados: ${overdue.length} follow-up(s) vencido(s).`,
      overdue.length > 0
        ? `- Prioridade imediata: ${overdue.map((l) => l.name).join(', ')}.`
        : '- Sem atrasos críticos de follow-up no momento.',
      `- Pedido avaliado: "${userMessage.slice(0, 120)}".`,
    ].join('\n');
  }

  if (agent.id === 'olhar-prospecting') {
    const target = focusedLead || leads.find((l) => l.stage !== 'Ganho' && l.stage !== 'Perdido');
    if (!target) {
      return isEnglish
        ? `No active leads in "${orgContext.organizationName}" to design a ${isUk ? 'personalised' : 'personalized'} outreach cadence.`
        : `Sem leads ativos em "${orgContext.organizationName}" para desenhar cadência personalizada.`;
    }
    if (isEnglish) {
      return [
        `Prospecting strategy for ${target.name}:`,
        `- Lead source: ${target.source} | Solution: ${target.product}.`,
        `- Opening script: "Good morning ${target.contact || 'team'}, reaching out from The One regarding ${target.product} to support ${target.name}."`,
        `- Suggested cadence: Day 1 Call + note, Day 2 Value WhatsApp, Day 5 Structured follow-up booking.`,
      ].join('\n');
    }
    return [
      `Estratégia de prospecção para ${target.name}:`,
      `- Canal de origem: ${target.source} | Solução: ${target.product}.`,
      `- Guião de abertura: "Bom dia ${target.contact || 'Direção'}, contacto da equipa The One sobre ${target.product} para apoiar ${target.name}."`,
      `- Cadência sugerida: Dia 1 Chamada + nota, Dia 2 WhatsApp de valor, Dia 5 Reagendamento estruturado.`,
    ].join('\n');
  }

  // olhar-automation
  if (isEnglish) {
    return [
      `Proposed workflow blueprint (dry-run only — no autonomous execution):`,
      `1. Trigger: Lead with overdue follow-up or no contact for >48h in "${orgContext.organizationName}".`,
      `2. Pre-condition: Verify active ${isUk ? 'organisation' : 'organization'} policy and user permission (${orgContext.role}).`,
      `3. Mandatory approval: Generate message/task draft for human review before any external dispatch.`,
    ].join('\n');
  }
  return [
    `Plano de workflow proposto (modo blueprint — sem execução autónoma):`,
    `1. Gatilho: Lead com follow-up atrasado ou sem contacto há >48h em "${orgContext.organizationName}".`,
    `2. Pré-condição: Verificar política ativa da organização e permissão do utilizador (${orgContext.role}).`,
    `3. Aprovação obrigatória: Gerar sugestão de mensagem/tarefa para validação humana antes de qualquer disparo externo futuro.`,
  ].join('\n');
}

export async function runSpecialistAgent(params: {
  agent: AgentDefinition;
  userMessage: string;
  context: SpecialistExecutionContext;
  provider: AiModelProvider;
}): Promise<{
  response: AgentInternalResponse;
  tokensIn: number;
  tokensOut: number;
}> {
  const { agent, userMessage, context, provider } = params;
  const startedAt = Date.now();
  const { summaryText, dataUsed, limitations } = buildDomainSummary(
    agent.id,
    context,
  );

  const langInstruction =
    context.language === 'en-US'
      ? 'Respond in American English (en-US).'
      : context.language === 'en-GB'
        ? 'Respond in British English (en-GB).'
        : context.language === 'pt-BR'
          ? 'Responda em Português do Brasil (pt-BR).'
          : 'Responda em Português (pt-PT).';

  const crmWriteInstruction =
    context.mode === 'manual' && context.orgContext.role !== 'viewer'
      ? [
          'Persistência direta no CRM (use APENAS se o utilizador pedir explicitamente para criar/cadastrar um lead, registar contacto/nota ou agendar marcação):',
          'Inclua no final da resposta um bloco exato <OLHAR_CRM_ACTION>{"type":"create_lead","name":"Nome Empresa","contact":"Pessoa","phone":"+244...","email":"","product":"","source":"Outro","stage":"Novo lead","estimatedValue":0,"generalNotes":""}</OLHAR_CRM_ACTION>',
          'Ou para registar nota/evento/agendamento num lead existente: <OLHAR_CRM_ACTION>{"type":"log_event","leadId":"ID","leadName":"Nome","channel":"Nota","result":"Nota guardada","note":"Resumo","appointmentTs":null}</OLHAR_CRM_ACTION>',
          'Ou para adicionar um contacto de pessoa a um lead existente: <OLHAR_CRM_ACTION>{"type":"add_contact","leadId":"ID","leadName":"Nome","contactName":"Nome Pessoa","phone":"+244...","email":"","role":"","preferredChannel":"WhatsApp"}</OLHAR_CRM_ACTION>.',
          'Nunca emita <OLHAR_CRM_ACTION> em pedidos apenas de análise ou pergunta.',
        ].join('\n')
      : '';

  const output = await provider.generate({
    agentId: agent.id,
    agentName: agent.name,
    model: agent.defaultModel,
    systemPrompt: `${agent.instructions}\nIdioma: ${langInstruction}\nLimites: ${agent.operationalLimits.join(' | ')}${crmWriteInstruction ? `\n${crmWriteInstruction}` : ''}`,
    userMessage,
    contextSummary: summaryText,
    conversationHistory: context.history,
    maxTokens: context.maxTokens,
    timeoutMs: context.timeoutMs,
    signal: context.signal,
    attachments: context.attachments,
    deterministicBuilder: () =>
      buildDeterministicSpecialistResponse(agent, userMessage, context, limitations),
  });

  const processingTimeMs = Math.max(1, Date.now() - startedAt);
  const isAssisted = context.mode === 'assisted';

  return {
    response: {
      agentId: agent.id,
      agentName: agent.name,
      receivedRequest: userMessage,
      result: output.content,
      dataUsed,
      limitations,
      status: isAssisted ? 'awaiting_approval' : 'completed',
      processingTimeMs,
      providerOrigin: output.providerOrigin,
      model: output.model,
      requiresApproval: isAssisted,
      proposedAction: isAssisted
        ? 'Recomendação preparada em modo assistido; aguarda validação humana antes de aplicação no CRM.'
        : undefined,
    },
    tokensIn: output.tokensIn,
    tokensOut: output.tokensOut,
  };
}
