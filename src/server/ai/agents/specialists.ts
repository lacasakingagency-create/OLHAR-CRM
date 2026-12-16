import {
  AgentDefinition,
  AgentId,
  AgentInternalResponse,
  AiLanguage,
  ExecutionMode,
  IsolatedFinanceRecord,
  IsolatedLeadRecord,
  IsolatedMarketingMetric,
  IsolatedOrgContext,
} from '../../../features/ai/types/ai';
import { AiModelProvider } from '../../providers/aiProvider';

export interface SpecialistExecutionContext {
  orgContext: IsolatedOrgContext;
  leads: IsolatedLeadRecord[];
  marketingMetrics: IsolatedMarketingMetric[];
  financeRecords: IsolatedFinanceRecord[];
  focusedLead: IsolatedLeadRecord | null;
  history: { role: 'user' | 'assistant'; content: string }[];
  mode: ExecutionMode;
  language?: AiLanguage;
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

function buildDomainSummary(
  agentId: AgentId,
  ctx: SpecialistExecutionContext,
): { summaryText: string; dataUsed: string[]; limitations: string[] } {
  const { leads, marketingMetrics, financeRecords, focusedLead, orgContext } = ctx;
  const dataUsed: string[] = [];
  const limitations: string[] = [];

  if (focusedLead) {
    dataUsed.push(`Lead em foco: ${focusedLead.name} (${focusedLead.stage})`);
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
        summaryText: `Org: ${orgContext.organizationName}. Leads ativos: ${active.map((l) => `${l.name} [${l.stage}, ${l.product}, ${l.estimatedValue ?? 0} Kz]`).join('; ') || 'nenhum'}. Perdidos: ${lost.map((l) => `${l.name} (${l.generalNotes || 'sem motivo'})`).join('; ') || 'nenhum'}.`,
        dataUsed,
        limitations,
      };
    }

    case 'olhar-marketing': {
      if (marketingMetrics.length === 0) {
        limitations.push('Não existem métricas ou campanhas de marketing registadas nesta organização.');
      } else {
        dataUsed.push(`${marketingMetrics.length} campanhas de marketing`);
      }
      if (leads.length > 0) {
        const sources = leads.reduce<Record<string, number>>((acc, l) => {
          acc[l.source] = (acc[l.source] || 0) + 1;
          return acc;
        }, {});
        dataUsed.push(`Origens CRM: ${Object.keys(sources).join(', ')}`);
      }
      return {
        summaryText:
          marketingMetrics.length > 0
            ? marketingMetrics
                .map(
                  (m) =>
                    `${m.campaignName} (${m.channel}): ${m.leadsGenerated} leads, ${m.conversions} conversões, investimento ${m.spend} Kz (${m.periodLabel})`,
                )
                .join('\n')
            : 'Nenhuma métrica de campanha ou anúncio disponível.',
        dataUsed,
        limitations,
      };
    }

    case 'olhar-support': {
      const totalEvents = leads.reduce((sum, l) => sum + l.events.length, 0);
      if (totalEvents === 0) {
        limitations.push('Sem histórico de interações registado nos leads desta organização.');
      } else {
        dataUsed.push(`${totalEvents} registos de atendimento/contacto`);
      }
      limitations.push('Modo preparação: o envio automático por WhatsApp/Email/Chamada está desativado.');
      return {
        summaryText: focusedLead
          ? `Cliente ${focusedLead.name} (${focusedLead.contact || 'sem contacto'}), eventos: ${focusedLead.events.map((e) => `${e.type} (${e.res}): ${e.note}`).join(' | ') || 'nenhum'}`
          : `Total de interações no histórico: ${totalEvents}.`,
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
          dataUsed.push(`${financeRecords.length} registos financeiros`);
        }
        if (leads.length > 0) {
          dataUsed.push(`${won.length} negócios ganhos / ${closed.length} encerrados`);
        }
      }
      return {
        summaryText:
          financeRecords.length > 0
            ? financeRecords
                .map((f) => `${f.label} [${f.type}]: ${f.amount} ${f.currency} (${f.periodLabel})`)
                .join('\n')
            : 'Sem registos financeiros disponíveis.',
        dataUsed,
        limitations,
      };
    }

    case 'olhar-intelligence': {
      if (leads.length === 0) {
        limitations.push('Base de dados CRM vazia nesta organização; impossível extrair padrões estatísticos.');
      } else {
        dataUsed.push(`${leads.length} leads, ${marketingMetrics.length} métricas de aquisição, ${financeRecords.length} registos financeiros`);
      }
      return {
        summaryText: `Total leads: ${leads.length}. Etapas: ${leads.map((l) => `${l.name}:${l.stage}`).join(', ') || 'nenhum'}.`,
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
        summaryText: `Utilizador: ${orgContext.userName} (${orgContext.role}). Atrasos: ${overdue.map((l) => `${l.name} (${l.nextActionLabel})`).join(', ') || 'nenhum'}.`,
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
        summaryText: focusedLead
          ? `Alvo: ${focusedLead.name} | Produto: ${focusedLead.product} | Origem: ${focusedLead.source} | Notas: ${focusedLead.generalNotes || '—'}`
          : leads
              .slice(0, 5)
              .map((l) => `${l.name} (${l.stage}, ${l.product})`)
              .join('; ') || 'Sem leads.',
        dataUsed,
        limitations,
      };
    }

    case 'olhar-automation': {
      dataUsed.push(`Política da org: modo autónomo desativado, apenas blueprint/dry-run`);
      limitations.push('Execução autónoma de workflows externos desativada nesta fase.');
      return {
        summaryText: `Leads com follow-up/atraso elegíveis para blueprint futuro: ${leads.length}.`,
        dataUsed,
        limitations,
      };
    }

    default:
      return {
        summaryText: '',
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
  const { leads, marketingMetrics, financeRecords, focusedLead, orgContext, language } = ctx;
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
          ? `- Priority lead: ${top.name} (Stage: ${top.stage}, Product: ${top.product}, Value: ${top.estimatedValue ?? 0} Kz).`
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
        ? `- Lead prioritário: ${top.name} (Etapa: ${top.stage}, Produto: ${top.product}, Valor: ${top.estimatedValue ?? 0} Kz).`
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
        `- Opening script: "Good morning ${target.contact || 'team'}, reaching out from OLHAR regarding ${target.product} to support ${target.name}."`,
        `- Suggested cadence: Day 1 Call + note, Day 2 Value WhatsApp, Day 5 Structured follow-up booking.`,
      ].join('\n');
    }
    return [
      `Estratégia de prospecção para ${target.name}:`,
      `- Canal de origem: ${target.source} | Solução: ${target.product}.`,
      `- Guião de abertura: "Bom dia ${target.contact || 'Direção'}, contacto da equipa OLHAR sobre ${target.product} para apoiar ${target.name}."`,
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

  const output = await provider.generate({
    agentId: agent.id,
    agentName: agent.name,
    model: agent.defaultModel,
    systemPrompt: `${agent.instructions}\nIdioma: ${langInstruction}\nLimites: ${agent.operationalLimits.join(' | ')}`,
    userMessage,
    contextSummary: summaryText,
    conversationHistory: context.history,
    maxTokens: context.maxTokens,
    timeoutMs: context.timeoutMs,
    signal: context.signal,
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
