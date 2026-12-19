import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  Clock,
  DollarSign,
  History,
  MessageSquare,
  Pause,
  PhoneCall,
  PhoneForwarded,
  Play,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Square,
  UserCheck,
  X,
} from 'lucide-react';
import {
  isRealOrganizationUuid,
  isSupabaseConfigured,
  useRealtimeAutomationRuns,
  useRealtimeCalls,
  useRealtimeConversations,
  useRealtimeMessages,
} from '../../../lib/supabase';
import { AuthUser, Lead } from '../../../types/crm';
import { AgentId } from '../../ai/types/ai';
import {
  approvePendingWhatsappMessage,
  controlAutonomousCommMission,
  fetchCommunicationState,
  initiateManualCall,
  markConversationCompleted,
  saveAgentCommConfig,
  saveCommBudgetPolicy,
  saveCommChannel,
  saveCommConsent,
  saveCommTemplate,
  sendManualWhatsapp,
  startAutonomousCommMission,
  syncScopedLeadsToCommEngine,
  triggerHumanHandoff,
} from '../services/communicationClient';
import {
  AgentCommunicationConfig,
  CommChannelType,
  CommConversationStatus,
  CommLanguage,
  CommunicationStateSnapshot,
  ProductScope,
} from '../types/communication';

type CommTab =
  | 'whatsapp'
  | 'chamadas'
  | 'conversas'
  | 'agentes'
  | 'historico'
  | 'configuracoes'
  | 'custos';

interface CommunicationCenterProps {
  authUser: AuthUser;
  organizationId?: string;
  productScope?: ProductScope;
  leads: Lead[];
}

const AGENT_NAMES: Record<AgentId, string> = {
  'olhar-orchestrator': 'OLHAR Orquestrador',
  'olhar-sales': 'OLHAR Vendas',
  'olhar-marketing': 'OLHAR Marketing',
  'olhar-support': 'OLHAR Atendimento',
  'olhar-finance': 'OLHAR Financeiro',
  'olhar-intelligence': 'OLHAR Inteligência',
  'olhar-management': 'OLHAR Gestão',
  'olhar-prospecting': 'OLHAR Prospecção',
  'olhar-automation': 'OLHAR Automação',
};

const LANGUAGE_LABELS: { id: CommLanguage; label: string }[] = [
  { id: 'pt-AO', label: 'Português (Angola)' },
  { id: 'pt-PT', label: 'Português (Portugal)' },
  { id: 'pt-BR', label: 'Português (Brasil)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'en-GB', label: 'English (UK)' },
];

export function CommunicationCenter({
  authUser,
  organizationId: propOrganizationId,
  productScope: propProductScope = 'olhar-crm',
  leads,
}: CommunicationCenterProps) {
  const organizationId =
    propOrganizationId ||
    authUser.activeOrganizationId ||
    (isSupabaseConfigured ? '' : `user-${authUser.id}`);
  const userId = authUser.id;

  const [productScope, setProductScope] = useState<ProductScope>(propProductScope);
  useEffect(() => {
    setProductScope(propProductScope);
  }, [propProductScope]);
  const [tab, setTab] = useState<CommTab>('whatsapp');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<CommChannelType | 'all'>('all');
  const [periodFilter, setPeriodFilter] = useState<'today' | '7d' | '30d' | 'all'>('30d');

  const [snapshot, setSnapshot] = useState<CommunicationStateSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // WhatsApp & Conversas state
  const [selectedConvId, setSelectedConvId] = useState<string>('');
  const [waToPhone, setWaToPhone] = useState<string>('');
  const [waLeadId, setWaLeadId] = useState<string>('');
  const [waAgentId, setWaAgentId] = useState<AgentId>('olhar-support');
  const [waSenderType, setWaSenderType] = useState<'ai_agent' | 'human_staff'>('ai_agent');
  const [waTemplateId, setWaTemplateId] = useState<string>('');
  const [waBody, setWaBody] = useState<string>('');
  const [inboxStatusFilter, setInboxStatusFilter] = useState<CommConversationStatus | 'all'>('all');
  const [inboxAssigneeFilter, setInboxAssigneeFilter] = useState<'all' | 'ai_agent' | 'human_staff'>('all');

  // Chamadas state
  const [callAgentId, setCallAgentId] = useState<AgentId>('olhar-sales');
  const [callPhone, setCallPhone] = useState<string>('');
  const [callLeadId, setCallLeadId] = useState<string>('');
  const [callObjective, setCallObjective] = useState<string>('Acompanhamento comercial e qualificação');
  const [callApprovedConfirm, setCallApprovedConfirm] = useState<boolean>(false);
  const [selectedCallId, setSelectedCallId] = useState<string>('');

  // Missão autónoma state
  const [autoAgentId, setAutoAgentId] = useState<AgentId>('olhar-prospecting');
  const [autoChannel, setAutoChannel] = useState<CommChannelType>('whatsapp');
  const [autoObjective, setAutoObjective] = useState<string>('');
  const [autoTemplateId, setAutoTemplateId] = useState<string>('');

  // Configurações state
  const [editingAgentId, setEditingAgentId] = useState<AgentId>('olhar-support');
  const [agentDraft, setAgentDraft] = useState<AgentCommunicationConfig | null>(null);
  const [budgetCost, setBudgetCost] = useState('15');
  const [budgetMsgs, setBudgetMsgs] = useState('250');
  const [budgetCalls, setBudgetCalls] = useState('50');
  const [budgetTransferPhone, setBudgetTransferPhone] = useState('');

  // Consentimento rápido state
  const [consentPhone, setConsentPhone] = useState('');
  const [consentWa, setConsentWa] = useState(true);
  const [consentCalls, setConsentCalls] = useState(true);
  const [consentAuto, setConsentAuto] = useState(false);
  const [consentOptOut, setConsentOptOut] = useState(false);

  // Template WhatsApp state
  const [tplName, setTplName] = useState('');
  const [tplBody, setTplBody] = useState('Olá {{nome}}, damos seguimento ao seu contacto comercial.');
  const [tplCategory, setTplCategory] = useState<'utility' | 'marketing' | 'authentication'>('utility');
  const [tplSid, setTplSid] = useState('');

  // Canal telefónico state
  const [chnType, setChnType] = useState<CommChannelType>('whatsapp');
  const [chnName, setChnName] = useState('Linha Principal');
  const [chnPhone, setChnPhone] = useState('');

  const refreshState = useCallback(async () => {
    if (!organizationId) {
      setLoading(false);
      setFeedback({
        type: 'err',
        text: 'Organização ativa ainda não foi resolvida no Supabase. Recarregue a página.',
      });
      return;
    }
    try {
      const state = await fetchCommunicationState({
        organizationId,
        userId,
        productScope,
        agentId: agentFilter,
        channelType: channelFilter,
        period: periodFilter,
      });
      setSnapshot(state);
      setBudgetCost(String(state.budgetPolicy.dailyCostLimitUsd));
      setBudgetMsgs(String(state.budgetPolicy.dailyMessageLimit));
      setBudgetCalls(String(state.budgetPolicy.dailyCallLimit));
      setBudgetTransferPhone(state.budgetPolicy.humanTransferPhoneE164 || '');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao carregar comunicação.',
      });
    } finally {
      setLoading(false);
    }
  }, [agentFilter, channelFilter, organizationId, periodFilter, productScope, userId]);

  useEffect(() => {
    if (organizationId && productScope === 'olhar-crm') {
      void syncScopedLeadsToCommEngine({
        organizationId,
        userId,
        productScope,
        leads,
      }).catch(() => undefined);
    }
  }, [leads, organizationId, productScope, userId]);

  useEffect(() => {
    setLoading(true);
    setSelectedConvId('');
    setSelectedCallId('');
    void refreshState();
  }, [refreshState]);

  const commRealtimeEnabled =
    isSupabaseConfigured && isRealOrganizationUuid(organizationId);

  useRealtimeConversations({
    organizationId,
    productScope,
    enabled: commRealtimeEnabled,
    onSync: refreshState,
  });

  useRealtimeMessages({
    organizationId,
    productScope,
    conversationId: selectedConvId || undefined,
    enabled: commRealtimeEnabled,
    onSync: refreshState,
  });

  useRealtimeCalls({
    organizationId,
    productScope,
    enabled: commRealtimeEnabled,
    onSync: refreshState,
  });

  useRealtimeAutomationRuns({
    organizationId,
    productScope,
    enabled: commRealtimeEnabled,
    onSync: refreshState,
  });

  useEffect(() => {
    if (!snapshot) return;
    const found = snapshot.agentConfigs.find((c) => c.agentId === editingAgentId);
    if (found) setAgentDraft({ ...found });
  }, [editingAgentId, snapshot]);

  const activeConv = useMemo(() => {
    if (!snapshot) return null;
    if (selectedConvId) {
      return snapshot.conversations.find((c) => c.id === selectedConvId) || null;
    }
    const list =
      tab === 'whatsapp'
        ? snapshot.conversations.filter((c) => c.channelType === 'whatsapp')
        : snapshot.conversations;
    return list[0] || null;
  }, [selectedConvId, snapshot, tab]);

  const activeConvMessages = useMemo(() => {
    if (!snapshot || !activeConv) return [];
    return snapshot.messagesByConversation[activeConv.id] || [];
  }, [activeConv, snapshot]);

  const filteredConversations = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.conversations.filter((c) => {
      if (tab === 'whatsapp' && c.channelType !== 'whatsapp') return false;
      if (tab === 'conversas') {
        if (inboxStatusFilter !== 'all' && c.status !== inboxStatusFilter) return false;
        if (inboxAssigneeFilter !== 'all' && c.assignedType !== inboxAssigneeFilter) {
          return false;
        }
      }
      if (agentFilter !== 'all' && c.assignedAgentId !== agentFilter) return false;
      if (channelFilter !== 'all' && c.channelType !== channelFilter) return false;
      return true;
    });
  }, [agentFilter, channelFilter, inboxAssigneeFilter, inboxStatusFilter, snapshot, tab]);

  const pendingApprovalMessages = useMemo(() => {
    if (!snapshot) return [];
    const list: { convId: string; contactName: string; phone: string; msg: typeof snapshot.messagesByConversation[string][number] }[] = [];
    for (const conv of snapshot.conversations) {
      const msgs = snapshot.messagesByConversation[conv.id] || [];
      for (const m of msgs) {
        if (m.approvalStatus === 'pending_approval') {
          list.push({
            convId: conv.id,
            contactName: conv.contactName,
            phone: conv.contactPhoneE164,
            msg: m,
          });
        }
      }
    }
    return list;
  }, [snapshot]);

  const selectedCall = useMemo(() => {
    if (!snapshot || snapshot.calls.length === 0) return null;
    return (
      snapshot.calls.find((c) => c.id === selectedCallId) || snapshot.calls[0]
    );
  }, [selectedCallId, snapshot]);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFeedback(null);
    try {
      await fn();
      await refreshState();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Falha na operação.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSendWa = (e: React.FormEvent) => {
    e.preventDefault();
    const targetPhone = waToPhone.trim() || activeConv?.contactPhoneE164 || '';
    if (!targetPhone) {
      setFeedback({ type: 'err', text: 'Indique um número de destino ou selecione um lead.' });
      return;
    }
    void runAction(async () => {
      const res = await sendManualWhatsapp({
        organizationId,
        userId,
        productScope,
        agentId: waAgentId,
        toPhone: targetPhone,
        body: waTemplateId ? undefined : waBody,
        templateId: waTemplateId || undefined,
        conversationId:
          activeConv && activeConv.contactPhoneE164 === targetPhone
            ? activeConv.id
            : undefined,
        leadId: waLeadId || activeConv?.leadId || null,
        senderType: waSenderType,
      });
      if (res.requiresApproval) {
        setFeedback({
          type: 'ok',
          text: 'Mensagem preparada e colocada na fila de aprovação humana.',
        });
      } else if (res.ok) {
        setWaBody('');
        setFeedback({ type: 'ok', text: 'Mensagem WhatsApp enviada.' });
      } else {
        setFeedback({
          type: 'err',
          text: res.error || 'Não foi possível enviar via Twilio WhatsApp.',
        });
      }
    });
  };

  const handleInitiateCall = (e: React.FormEvent) => {
    e.preventDefault();
    if (!callPhone.trim()) {
      setFeedback({ type: 'err', text: 'Indique o número de telefone para a chamada.' });
      return;
    }
    void runAction(async () => {
      const res = await initiateManualCall({
        organizationId,
        userId,
        productScope,
        agentId: callAgentId,
        toPhone: callPhone.trim(),
        objective: callObjective,
        leadId: callLeadId || null,
        alreadyApproved: callApprovedConfirm,
      });
      if (res.requiresApproval) {
        setFeedback({
          type: 'err',
          text: 'O agente requer aprovação humana explícita. Marque a confirmação de autorização antes de ligar.',
        });
      } else if (res.ok) {
        setFeedback({ type: 'ok', text: 'Chamada telefónica iniciada.' });
      } else {
        setFeedback({
          type: 'err',
          text: res.error || 'Chamada não iniciada pelo provedor.',
        });
      }
    });
  };

  const metrics = snapshot?.metrics;
  const integration = snapshot?.integrationStatus;

  const usageByAgent = useMemo(() => {
    if (!snapshot) return [];
    const map = new Map<
      string,
      { agentId: string; units: number; seconds: number; tokens: number; costUsd: number }
    >();
    for (const u of snapshot.usageRecords) {
      const key = u.agentId || 'sistema';
      const prev = map.get(key) || {
        agentId: key,
        units: 0,
        seconds: 0,
        tokens: 0,
        costUsd: 0,
      };
      prev.units += u.unitsCount;
      prev.seconds += u.durationSeconds;
      prev.tokens += u.tokensIn + u.tokensOut;
      prev.costUsd = Number((prev.costUsd + u.estimatedCostUsd).toFixed(6));
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.costUsd - a.costUsd);
  }, [snapshot]);

  return (
    <main
      aria-label="Central de Comunicação"
      className="mx-auto max-w-[1440px] px-4 pt-4 pb-24 sm:px-6 md:pb-10"
    >
      {/* Cabeçalho e Isolamento de Produto */}
      <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 sm:p-5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <PhoneCall
                className="h-5 w-5 text-[#6a381f] dark:text-[#ffffb3]"
                aria-hidden="true"
              />
              <h1 className="font-display text-xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
                CENTRAL DE COMUNICAÇÃO
              </h1>
              <span className="text-xs font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                · AI Communication Engine · Twilio WhatsApp & Voice + OpenAI Realtime
              </span>
            </div>
            <p className="mt-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Estado dos serviços externos:{' '}
              <strong>
                WhatsApp Twilio:{' '}
                {integration?.twilioWhatsappConfigured
                  ? `Ativo (${integration.configuredWhatsappNumber})`
                  : 'Credenciais pendentes no servidor'}
              </strong>{' '}
              ·{' '}
              <strong>
                Voz Twilio:{' '}
                {integration?.twilioVoiceConfigured
                  ? `Ativo (${integration.configuredVoiceNumber})`
                  : 'Credenciais pendentes'}
              </strong>{' '}
              ·{' '}
              <strong>
                OpenAI Realtime:{' '}
                {integration?.openaiRealtimeConfigured ? 'Ativo' : 'OPENAI_API_KEY pendente'}
              </strong>
            </p>
          </div>

          {/* Seletor isolado de CRM + Atualizar */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Isolamento por produto CRM"
              className="flex items-center gap-1 rounded-lg bg-[#f4f49e] p-1 dark:bg-[#1a0e08]"
            >
              {(
                [
                  { id: 'olhar-crm', label: 'OLHAR CRM' },
                  { id: 'redeaula-crm', label: 'RedeAula CRM' },
                ] as { id: ProductScope; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={productScope === item.id}
                  onClick={() => setProductScope(item.id)}
                  className={`min-h-[34px] cursor-pointer whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors ${
                    productScope === item.id
                      ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                      : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void refreshState()}
              disabled={loading || busy}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#e9e989] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Atualizar</span>
            </button>
          </div>
        </div>

        {/* Barra de filtros + KPIs reais */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
          <select
            aria-label="Filtrar por agente"
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
          >
            <option value="all">Todos os agentes (9)</option>
            {Object.entries(AGENT_NAMES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por canal"
            value={channelFilter}
            onChange={(e) =>
              setChannelFilter(e.target.value as CommChannelType | 'all')
            }
            className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
          >
            <option value="all">Todos os canais</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="voice">Chamadas de Voz</option>
          </select>

          <select
            aria-label="Filtrar por período"
            value={periodFilter}
            onChange={(e) =>
              setPeriodFilter(e.target.value as 'today' | '7d' | '30d' | 'all')
            }
            className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
          >
            <option value="today">Hoje</option>
            <option value="7d">Últimos 7 dias</option>
            <option value="30d">Últimos 30 dias</option>
            <option value="all">Todo o histórico</option>
          </select>
        </div>

        {/* Métricas reais do período */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              WhatsApp (Rec / Env)
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              {metrics?.messagesReceived ?? 0} / {metrics?.messagesSent ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Chamadas (Rec / Efet)
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              {metrics?.callsReceived ?? 0} / {metrics?.callsMade ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Atendidas / Transferidas
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              {metrics?.callsAnswered ?? 0} / {metrics?.callsTransferred ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Resolvidas pela IA
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              {metrics?.resolvedByAi ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Transferidas p/ Humanos
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              {metrics?.handedOffToHuman ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/75 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
            <p className="text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Custo estimado (USD)
            </p>
            <p className="font-mono-num mt-0.5 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              ${(metrics?.totalEstimatedCostUsd ?? 0).toFixed(4)}
            </p>
          </div>
        </div>

        {/* 7 Separadores da Central de Comunicação */}
        <div
          role="tablist"
          aria-label="Separadores da Central de Comunicação"
          className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15"
        >
          {(
            [
              { id: 'whatsapp', label: 'WhatsApp', Icon: MessageSquare },
              { id: 'chamadas', label: 'Chamadas', Icon: PhoneCall },
              { id: 'conversas', label: 'Conversas', Icon: UserCheck },
              { id: 'agentes', label: 'Agentes em atendimento', Icon: Bot },
              { id: 'historico', label: 'Histórico', Icon: History },
              { id: 'configuracoes', label: 'Configurações', Icon: Settings },
              { id: 'custos', label: 'Custos e utilização', Icon: DollarSign },
            ] as { id: CommTab; label: string; Icon: typeof MessageSquare }[]
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors ${
                tab === id
                  ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'bg-[#f4f49e] text-[#6a381f]/80 hover:text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]/80 dark:hover:text-[#ffffb3]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`mt-4 flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === 'err'
              ? 'border-[#C2410C]/40 bg-[#FDEADF] text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]'
              : 'border-[#15803D]/35 bg-[#E6F7ED] text-[#14532D] dark:border-[#4CC38A]/35 dark:bg-[#143322] dark:text-[#A7F3D0]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer p-1"
            aria-label="Fechar aviso"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* TAB 1: WHATSAPP */}
      {tab === 'whatsapp' && snapshot && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[320px_1fr]">
          {/* Inbox WhatsApp + Aprovações pendentes */}
          <aside className="space-y-4">
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Conversas WhatsApp ({filteredConversations.length})
              </h2>
              {filteredConversations.length === 0 ? (
                <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                  Nenhuma conversa WhatsApp registada para {productScope === 'olhar-crm' ? 'OLHAR CRM' : 'RedeAula CRM'}.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {filteredConversations.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedConvId(c.id);
                          setWaToPhone(c.contactPhoneE164);
                        }}
                        className={`w-full cursor-pointer rounded-lg border p-2.5 text-left text-xs transition-colors ${
                          activeConv?.id === c.id
                            ? 'border-[#6a381f] bg-[#f4f49e] dark:border-[#ffffb3] dark:bg-[#1a0e08]'
                            : 'border-[#6a381f]/15 hover:bg-[#f4f49e]/60 dark:border-[#ffffb3]/15 dark:hover:bg-[#1a0e08]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-bold text-[#6a381f] dark:text-[#ffffb3]">
                            {c.contactName}
                          </span>
                          <span className="font-mono-num text-[10px] text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                            {c.status}
                          </span>
                        </div>
                        <p className="font-mono-num text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          {c.contactPhoneE164}
                        </p>
                        <p className="mt-1 truncate text-[11px] text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                          {c.lastMessagePreview}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {pendingApprovalMessages.length > 0 && (
              <div className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] p-4 text-xs text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]">
                <h3 className="font-display font-bold">
                  Aprovação humana pendente ({pendingApprovalMessages.length})
                </h3>
                <ul className="mt-2 space-y-2.5">
                  {pendingApprovalMessages.map(({ contactName, phone, msg }) => (
                    <li
                      key={msg.id}
                      className="rounded-lg border border-current/20 bg-[#ffffb3]/60 p-2.5 dark:bg-[#1a0e08]/60"
                    >
                      <p className="font-semibold">
                        {contactName} ({phone})
                      </p>
                      <p className="mt-1">{msg.body}</p>
                      <div className="mt-2 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              const r = await approvePendingWhatsappMessage({
                                organizationId,
                                userId,
                                productScope,
                                messageId: msg.id,
                                approved: true,
                              });
                              setFeedback({
                                type: r.ok ? 'ok' : 'err',
                                text: r.ok
                                  ? 'Mensagem aprovada e enviada.'
                                  : r.error || 'Falha no envio após aprovação.',
                              });
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#6a381f] px-2.5 py-1 text-[11px] font-semibold text-[#ffffb3]"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>Aprovar e enviar</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              await approvePendingWhatsappMessage({
                                organizationId,
                                userId,
                                productScope,
                                messageId: msg.id,
                                approved: false,
                              });
                              setFeedback({ type: 'ok', text: 'Envio recusado.' });
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded border border-current/30 px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                          <span>Recusar</span>
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </aside>

          {/* Painel de Conversa + Envio Manual */}
          <section className="flex flex-col rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            {activeConv ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#6a381f]/15 pb-3 dark:border-[#ffffb3]/15">
                  <div>
                    <h3 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      {activeConv.contactName} ·{' '}
                      <span className="font-mono-num text-xs font-medium">
                        {activeConv.contactPhoneE164}
                      </span>
                    </h3>
                    <p className="text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      Estado: {activeConv.status} · Responsável:{' '}
                      {activeConv.assignedType === 'ai_agent'
                        ? AGENT_NAMES[activeConv.assignedAgentId || 'olhar-support']
                        : activeConv.assignedType === 'human_staff'
                          ? 'Funcionário humano'
                          : 'Não atribuído'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          await triggerHumanHandoff({
                            organizationId,
                            userId,
                            productScope,
                            operation: 'transfer_conversation',
                            conversationId: activeConv.id,
                            fromAgentId: activeConv.assignedAgentId || 'olhar-support',
                            reason: 'Transferência manual solicitada pelo operador',
                          });
                          setFeedback({
                            type: 'ok',
                            text: 'Conversa transferida para atendimento humano.',
                          });
                        })
                      }
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                    >
                      <PhoneForwarded className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Transferir p/ humano</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(async () => {
                          await markConversationCompleted({
                            organizationId,
                            userId,
                            productScope,
                            conversationId: activeConv.id,
                          });
                          setFeedback({ type: 'ok', text: 'Conversa concluída.' });
                        })
                      }
                      className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg bg-[#6a381f] px-2.5 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Concluir</span>
                    </button>
                  </div>
                </div>

                <div className="my-3 max-h-[320px] flex-1 space-y-2.5 overflow-y-auto pr-1">
                  {activeConvMessages.map((m) => {
                    const out = m.direction === 'outbound';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${out ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-lg border px-3 py-2 text-xs ${
                            out
                              ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                              : 'border-[#6a381f]/20 bg-[#f4f49e] text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]'
                          }`}
                        >
                          <p className="whitespace-pre-wrap">{m.body}</p>
                          <p className="font-mono-num mt-1 text-[10px] opacity-75">
                            {new Date(m.createdAt).toLocaleTimeString('pt-PT')} ·{' '}
                            {m.deliveryStatus}
                            {m.approvalStatus === 'pending_approval'
                              ? ' · aguarda aprovação'
                              : ''}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="mb-3 rounded-lg border border-dashed border-[#6a381f]/25 p-5 text-center text-xs text-[#6a381f]/75 dark:border-[#ffffb3]/25 dark:text-[#ffffb3]/75">
                Selecione uma conversa à esquerda ou inicie abaixo um novo envio WhatsApp autorizado.
              </div>
            )}

            {/* Composer de envio manual / início de conversa */}
            <form
              onSubmit={handleSendWa}
              className="space-y-3 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15"
            >
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    Lead do CRM (opcional)
                  </label>
                  <select
                    value={waLeadId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setWaLeadId(id);
                      const found = leads.find((l) => l.id === id);
                      if (found) {
                        const phone = found.phone || found.contacts?.[0]?.phone || '';
                        if (phone) setWaToPhone(phone);
                      }
                    }}
                    className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    <option value="">Selecionar cliente do CRM...</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.phone || 'sem tel'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    Número WhatsApp (E.164)
                  </label>
                  <input
                    type="text"
                    value={waToPhone}
                    onChange={(e) => setWaToPhone(e.target.value)}
                    placeholder="+244923000000"
                    className="font-mono-num min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    Agente / Remetente
                  </label>
                  <select
                    value={`${waSenderType}::${waAgentId}`}
                    onChange={(e) => {
                      const [st, ag] = e.target.value.split('::');
                      setWaSenderType(st as 'ai_agent' | 'human_staff');
                      setWaAgentId(ag as AgentId);
                    }}
                    className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    <option value="human_staff::olhar-support">
                      Equipa Humana ({authUser.name})
                    </option>
                    {Object.entries(AGENT_NAMES).map(([id, name]) => (
                      <option key={id} value={`ai_agent::${id}`}>
                        Agente: {name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    Template WhatsApp (fora 24h)
                  </label>
                  <select
                    value={waTemplateId}
                    onChange={(e) => setWaTemplateId(e.target.value)}
                    className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    <option value="">Texto livre (dentro janela 24h)</option>
                    {snapshot.templates
                      .filter((t) => t.approvalStatus === 'approved')
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          Template: {t.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {!waTemplateId && (
                <textarea
                  rows={2}
                  value={waBody}
                  onChange={(e) => setWaBody(e.target.value)}
                  placeholder="Escreva a mensagem WhatsApp..."
                  className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                  Requer consentimento ativo em Configurações e janela de 24h (ou template aprovado).
                </p>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Enviar WhatsApp</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* TAB 2: CHAMADAS */}
      {tab === 'chamadas' && snapshot && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[380px_1fr]">
          {/* Iniciar Chamada Telefónica Autorizada */}
          <form
            onSubmit={handleInitiateCall}
            className="space-y-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
          >
            <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Efetuar chamada telefónica
            </h2>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Cliente do CRM (opcional)
              </label>
              <select
                value={callLeadId}
                onChange={(e) => {
                  const id = e.target.value;
                  setCallLeadId(id);
                  const found = leads.find((l) => l.id === id);
                  if (found) {
                    const phone = found.phone || found.contacts?.[0]?.phone || '';
                    if (phone) setCallPhone(phone);
                  }
                }}
                className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="">Selecionar cliente...</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.phone || 'sem tel'})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Número de destino (E.164)
              </label>
              <input
                type="text"
                value={callPhone}
                onChange={(e) => setCallPhone(e.target.value)}
                placeholder="+244923000000"
                className="font-mono-num min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Agente de voz
              </label>
              <select
                value={callAgentId}
                onChange={(e) => setCallAgentId(e.target.value as AgentId)}
                className="min-h-[36px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {Object.entries(AGENT_NAMES).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Objetivo da chamada
              </label>
              <textarea
                rows={2}
                value={callObjective}
                onChange={(e) => setCallObjective(e.target.value)}
                className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 py-1.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[#6a381f] dark:text-[#ffffb3]">
              <input
                type="checkbox"
                checked={callApprovedConfirm}
                onChange={(e) => setCallApprovedConfirm(e.target.checked)}
              />
              <span>Confirmo aprovação humana explícita para marcar esta chamada</span>
            </label>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Iniciar chamada Twilio Voice</span>
            </button>
          </form>

          {/* Registo de Chamadas & Transcrição */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Registo de chamadas ({snapshot.calls.length})
            </h2>
            {snapshot.calls.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                Nenhuma chamada recebida ou efetuada ainda neste CRM.
              </p>
            ) : (
              <div className="mt-3 space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#6a381f]/20 text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/75">
                        <th className="py-2 pr-3">Direção</th>
                        <th className="py-2 pr-3">De / Para</th>
                        <th className="py-2 pr-3">Agente</th>
                        <th className="py-2 pr-3">Motor</th>
                        <th className="py-2 pr-3">Estado</th>
                        <th className="py-2 pr-3">Duração</th>
                        <th className="py-2">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                      {snapshot.calls.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedCallId(c.id)}
                          className="cursor-pointer hover:bg-[#f4f49e]/60 dark:hover:bg-[#1a0e08]/60"
                        >
                          <td className="py-2 pr-3 font-medium">
                            {c.direction === 'inbound' ? 'Recebida' : 'Efetuada'}
                          </td>
                          <td className="font-mono-num py-2 pr-3">
                            {c.fromNumberE164} → {c.toNumberE164}
                          </td>
                          <td className="py-2 pr-3">
                            {c.agentId ? AGENT_NAMES[c.agentId] : '—'}
                          </td>
                          <td className="py-2 pr-3">{c.voiceProvider}</td>
                          <td className="py-2 pr-3 font-semibold">{c.status}</td>
                          <td className="font-mono-num py-2 pr-3">
                            {c.durationSeconds}s
                          </td>
                          <td className="py-2">
                            {c.status !== 'transferred' && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  void runAction(async () => {
                                    await triggerHumanHandoff({
                                      organizationId,
                                      userId,
                                      productScope,
                                      operation: 'transfer_call',
                                      callId: c.id,
                                      reason: 'Transferência manual de chamada para atendente humano',
                                    });
                                    setFeedback({
                                      type: 'ok',
                                      text: 'Chamada transferida com contexto preservado.',
                                    });
                                  });
                                }}
                                className="cursor-pointer text-[11px] font-semibold underline"
                              >
                                Transferir humano
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {selectedCall && (
                  <div className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] p-3 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                    <p className="font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      Transcrição da chamada ({selectedCall.language} · Custo est. $
                      {selectedCall.estimatedCostUsd.toFixed(4)})
                    </p>
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-[#6a381f]/90 dark:text-[#ffffb3]/90">
                      {selectedCall.transcript || 'Sem transcrição registada.'}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: CONVERSAS UNIFICADAS */}
      {tab === 'conversas' && snapshot && (
        <section className="mt-4 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Caixa unificada de conversas ({filteredConversations.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={inboxStatusFilter}
                onChange={(e) =>
                  setInboxStatusFilter(e.target.value as CommConversationStatus | 'all')
                }
                className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="all">Todos os estados</option>
                <option value="open">Abertas</option>
                <option value="pending">Pendentes</option>
                <option value="human_handoff">Transferidas para humano</option>
                <option value="completed">Concluídas</option>
              </select>
              <select
                value={inboxAssigneeFilter}
                onChange={(e) =>
                  setInboxAssigneeFilter(
                    e.target.value as 'all' | 'ai_agent' | 'human_staff',
                  )
                }
                className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="all">Agentes IA + Humanos</option>
                <option value="ai_agent">Atendidas por Agentes IA</option>
                <option value="human_staff">Atendidas por Humanos</option>
              </select>
            </div>
          </div>

          {filteredConversations.length === 0 ? (
            <p className="mt-3 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
              Nenhuma conversa corresponde aos filtros selecionados.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#6a381f]/20 text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/75">
                    <th className="py-2 pr-3">Cliente</th>
                    <th className="py-2 pr-3">Canal</th>
                    <th className="py-2 pr-3">Estado</th>
                    <th className="py-2 pr-3">Responsável</th>
                    <th className="py-2 pr-3">Última mensagem</th>
                    <th className="py-2">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                  {filteredConversations.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3">
                        <span className="font-bold">{c.contactName}</span>
                        <span className="font-mono-num block text-[11px] opacity-75">
                          {c.contactPhoneE164}
                        </span>
                      </td>
                      <td className="py-2 pr-3 uppercase">{c.channelType}</td>
                      <td className="py-2 pr-3 font-semibold">{c.status}</td>
                      <td className="py-2 pr-3">
                        {c.assignedType === 'ai_agent'
                          ? AGENT_NAMES[c.assignedAgentId || 'olhar-support']
                          : c.assignedType === 'human_staff'
                            ? 'Equipa humana'
                            : 'Não atribuído'}
                      </td>
                      <td className="max-w-xs truncate py-2 pr-3">
                        {c.lastMessagePreview}
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedConvId(c.id);
                            setWaToPhone(c.contactPhoneE164);
                            setTab('whatsapp');
                          }}
                          className="cursor-pointer font-semibold underline"
                        >
                          Abrir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: AGENTES EM ATENDIMENTO + MODO AUTÓNOMO + HANDOFFS */}
      {tab === 'agentes' && snapshot && (
        <div className="mt-4 space-y-4">
          {/* Painel de Missões Autónomas */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Execução Autónoma de Comunicação (com pausa, paragem e limites)
            </h2>
            <p className="mt-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              O agente valida histórico, consentimento explícito, janela de 24h / template aprovado, horário e limites diários antes de cada envio.
            </p>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={autoAgentId}
                onChange={(e) => setAutoAgentId(e.target.value as AgentId)}
                className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {Object.entries(AGENT_NAMES).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={autoChannel}
                onChange={(e) => setAutoChannel(e.target.value as CommChannelType)}
                className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="whatsapp">Canal: WhatsApp</option>
                <option value="voice">Canal: Chamada Telefónica</option>
              </select>

              <select
                value={autoTemplateId}
                onChange={(e) => setAutoTemplateId(e.target.value)}
                className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="">Template automático / texto IA</option>
                {snapshot.templates
                  .filter((t) => t.approvalStatus === 'approved')
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      Template: {t.name}
                    </option>
                  ))}
              </select>

              <input
                type="text"
                value={autoObjective}
                onChange={(e) => setAutoObjective(e.target.value)}
                placeholder="Objetivo (ex: Follow-up propostas pendentes)"
                className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={busy || !autoObjective.trim()}
                onClick={() =>
                  void runAction(async () => {
                    const res = await startAutonomousCommMission({
                      organizationId,
                      userId,
                      productScope,
                      agentId: autoAgentId,
                      channel: autoChannel,
                      objective: autoObjective.trim(),
                      templateId: autoTemplateId || undefined,
                    });
                    setFeedback({
                      type: res.ok ? 'ok' : 'err',
                      text: res.error || res.mission.reportSummary,
                    });
                  })
                }
                className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Executar missão autónoma</span>
              </button>
            </div>

            {snapshot.missions.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
                {snapshot.missions.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/75 p-3 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold">
                          {AGENT_NAMES[m.agentId]} · {m.objective}
                        </span>
                        <p className="mt-0.5 text-[11px] opacity-80">
                          {m.reportSummary} (Estado: {m.status})
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {m.status === 'running' && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await controlAutonomousCommMission({
                                  organizationId,
                                  userId,
                                  productScope,
                                  missionId: m.id,
                                  action: 'pause',
                                });
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#6a381f]/25 px-2 py-1 text-[11px] font-semibold"
                          >
                            <Pause className="h-3 w-3" aria-hidden="true" />
                            <span>Pausar</span>
                          </button>
                        )}
                        {m.status === 'paused' && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await controlAutonomousCommMission({
                                  organizationId,
                                  userId,
                                  productScope,
                                  missionId: m.id,
                                  action: 'resume',
                                });
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#6a381f]/25 px-2 py-1 text-[11px] font-semibold"
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>Retomar</span>
                          </button>
                        )}
                        {(m.status === 'running' || m.status === 'paused') && (
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await controlAutonomousCommMission({
                                  organizationId,
                                  userId,
                                  productScope,
                                  missionId: m.id,
                                  action: 'stop',
                                });
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded bg-[#C2410C] px-2 py-1 text-[11px] font-semibold text-[#ffffb3]"
                          >
                            <Square className="h-3 w-3" aria-hidden="true" />
                            <span>Parar</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Fila de Transferências para Humanos */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Transferências para funcionários humanos ({snapshot.handoffs.length})
            </h2>
            {snapshot.handoffs.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                Nenhuma transferência pendente no momento.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {snapshot.handoffs.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/75 p-3 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">
                        De {AGENT_NAMES[h.fromAgentId]} · Estado: {h.status}
                      </span>
                      {h.status !== 'resolved' && (
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(async () => {
                              await triggerHumanHandoff({
                                organizationId,
                                userId,
                                productScope,
                                operation: 'resolve_handoff',
                                handoffId: h.id,
                                handoffStatus: 'resolved',
                              });
                              setFeedback({ type: 'ok', text: 'Atendimento concluído.' });
                            })
                          }
                          className="cursor-pointer rounded bg-[#6a381f] px-2.5 py-1 text-[11px] font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                        >
                          Marcar como resolvido
                        </button>
                      )}
                    </div>
                    <pre className="mt-1.5 whitespace-pre-wrap font-sans text-xs opacity-90">
                      {h.summary}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Resumo dos 9 agentes ativos */}
          <section className="grid gap-3 md:grid-cols-3">
            {snapshot.agentConfigs.map((cfg) => (
              <div
                key={cfg.agentId}
                className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-[#6a381f] dark:text-[#ffffb3]">
                    {AGENT_NAMES[cfg.agentId]}
                  </h3>
                  <span className="font-mono-num text-[11px] opacity-75">
                    {cfg.language}
                  </span>
                </div>
                <p className="mt-1 text-[11px] opacity-80">
                  Departamento: {cfg.department} · Horário: {cfg.serviceHours.start}–
                  {cfg.serviceHours.end}
                </p>
                <div className="mt-2 space-y-0.5 text-[11px]">
                  <p>
                    WhatsApp: {cfg.canReceiveMessages ? 'Recebe' : 'Off'} /{' '}
                    {cfg.canSendMessages ? 'Envia' : 'Off'}
                  </p>
                  <p>
                    Voz: {cfg.canReceiveCalls ? 'Atende' : 'Off'} /{' '}
                    {cfg.canMakeCalls ? 'Liga' : 'Off'}
                  </p>
                  <p>
                    Autónomo: {cfg.canWorkAutonomously ? 'Ativo' : 'Bloqueado'} ·
                    Aprovação humana: {cfg.requiresHumanApproval ? 'Sim' : 'Não'}
                  </p>
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {/* TAB 5: HISTÓRICO DE AUDITORIA */}
      {tab === 'historico' && snapshot && (
        <section className="mt-4 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
            Auditoria completa de comunicações ({snapshot.auditLogs.length})
          </h2>
          {snapshot.auditLogs.length === 0 ? (
            <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
              Sem eventos registados neste CRM ainda.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#6a381f]/20 text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/75">
                    <th className="py-2 pr-3">Data/Hora</th>
                    <th className="py-2 pr-3">Canal</th>
                    <th className="py-2 pr-3">Ator / Agente</th>
                    <th className="py-2 pr-3">Ação</th>
                    <th className="py-2 pr-3">Decisão</th>
                    <th className="py-2">Detalhes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                  {snapshot.auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="font-mono-num py-2 pr-3 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString('pt-PT')}
                      </td>
                      <td className="py-2 pr-3 uppercase">{log.channelType}</td>
                      <td className="py-2 pr-3">
                        {log.agentId ? AGENT_NAMES[log.agentId] : log.actorId}
                      </td>
                      <td className="font-mono-num py-2 pr-3">{log.action}</td>
                      <td className="py-2 pr-3 font-semibold">{log.decision}</td>
                      <td className="py-2 opacity-85">{log.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 6: CONFIGURAÇÕES */}
      {tab === 'configuracoes' && snapshot && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* Permissões detalhadas por Agente */}
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Permissões e perfil por agente
              </h2>
              <select
                value={editingAgentId}
                onChange={(e) => setEditingAgentId(e.target.value as AgentId)}
                className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {Object.entries(AGENT_NAMES).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            {agentDraft && (
              <div className="mt-3 space-y-3 text-xs">
                <div className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ['canReceiveMessages', 'Pode receber mensagens WhatsApp'],
                      ['canSendMessages', 'Pode enviar mensagens WhatsApp'],
                      ['canReceiveCalls', 'Pode receber chamadas'],
                      ['canMakeCalls', 'Pode efetuar chamadas'],
                      ['canInitiateConversations', 'Pode iniciar conversas proativas'],
                      ['canWorkAutonomously', 'Pode trabalhar em modo autónomo'],
                      ['requiresHumanApproval', 'Exige aprovação humana prévia'],
                    ] as [keyof AgentCommunicationConfig, string][]
                  ).map(([field, label]) => (
                    <label key={field} className="flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={Boolean(agentDraft[field])}
                        onChange={(e) =>
                          setAgentDraft({ ...agentDraft, [field]: e.target.checked })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Idioma de atendimento
                    </label>
                    <select
                      value={agentDraft.language}
                      onChange={(e) =>
                        setAgentDraft({
                          ...agentDraft,
                          language: e.target.value as CommLanguage,
                        })
                      }
                      className="min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    >
                      {LANGUAGE_LABELS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Limite diário de ações
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={agentDraft.dailyLimit}
                      onChange={(e) =>
                        setAgentDraft({
                          ...agentDraft,
                          dailyLimit: Number(e.target.value) || 1,
                        })
                      }
                      className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Departamento
                    </label>
                    <input
                      type="text"
                      value={agentDraft.department}
                      onChange={(e) =>
                        setAgentDraft({ ...agentDraft, department: e.target.value })
                      }
                      className="min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Número Twilio associado (opcional)
                    </label>
                    <input
                      type="text"
                      value={agentDraft.assignedPhoneNumber}
                      onChange={(e) =>
                        setAgentDraft({
                          ...agentDraft,
                          assignedPhoneNumber: e.target.value,
                        })
                      }
                      placeholder="+244..."
                      className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Horário início (HH:mm)
                    </label>
                    <input
                      type="time"
                      value={agentDraft.serviceHours.start}
                      onChange={(e) =>
                        setAgentDraft({
                          ...agentDraft,
                          serviceHours: {
                            ...agentDraft.serviceHours,
                            start: e.target.value,
                          },
                        })
                      }
                      className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium opacity-80">
                      Horário fim (HH:mm)
                    </label>
                    <input
                      type="time"
                      value={agentDraft.serviceHours.end}
                      onChange={(e) =>
                        setAgentDraft({
                          ...agentDraft,
                          serviceHours: {
                            ...agentDraft.serviceHours,
                            end: e.target.value,
                          },
                        })
                      }
                      className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium opacity-80">
                    Personalidade / Tom do agente
                  </label>
                  <textarea
                    rows={2}
                    value={agentDraft.personality}
                    onChange={(e) =>
                      setAgentDraft({ ...agentDraft, personality: e.target.value })
                    }
                    className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 py-1.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      await saveAgentCommConfig({
                        organizationId,
                        userId,
                        productScope,
                        config: agentDraft,
                      });
                      setFeedback({
                        type: 'ok',
                        text: `Permissões de ${AGENT_NAMES[agentDraft.agentId]} salvas.`,
                      });
                    })
                  }
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Guardar configuração do agente</span>
                </button>
              </div>
            )}
          </section>

          {/* Limites de Custo, Consentimento, Templates & Números */}
          <div className="space-y-4">
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Orçamento diário & número de transferência humana ({productScope})
              </h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] opacity-80">
                    Teto diário de custo (USD)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={budgetCost}
                    onChange={(e) => setBudgetCost(e.target.value)}
                    className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] opacity-80">
                    Telefone equipa humana (&lt;Dial&gt;)
                  </label>
                  <input
                    type="text"
                    value={budgetTransferPhone}
                    onChange={(e) => setBudgetTransferPhone(e.target.value)}
                    placeholder="+244923000000"
                    className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] opacity-80">
                    Limite mensagens/dia
                  </label>
                  <input
                    type="number"
                    value={budgetMsgs}
                    onChange={(e) => setBudgetMsgs(e.target.value)}
                    className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] opacity-80">
                    Limite chamadas/dia
                  </label>
                  <input
                    type="number"
                    value={budgetCalls}
                    onChange={(e) => setBudgetCalls(e.target.value)}
                    className="font-mono-num min-h-[34px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await saveCommBudgetPolicy({
                      organizationId,
                      userId,
                      productScope,
                      budgetPolicy: {
                        dailyCostLimitUsd: Number(budgetCost) || 15,
                        dailyMessageLimit: Number(budgetMsgs) || 250,
                        dailyCallLimit: Number(budgetCalls) || 50,
                        humanTransferPhoneE164: budgetTransferPhone.trim() || undefined,
                      },
                    });
                    setFeedback({ type: 'ok', text: 'Limites diários atualizados.' });
                  })
                }
                className="mt-3 min-h-[34px] cursor-pointer rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                Guardar limites
              </button>
            </section>

            {/* Consentimentos LGPD / Opt-out */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Consentimento & Opt-out de contactos ({snapshot.consents.length})
              </h2>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={consentPhone}
                  onChange={(e) => setConsentPhone(e.target.value)}
                  placeholder="Telefone E.164 (ex: +244923000111)"
                  className="font-mono-num min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={consentWa}
                      onChange={(e) => setConsentWa(e.target.checked)}
                    />
                    <span>WhatsApp</span>
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={consentCalls}
                      onChange={(e) => setConsentCalls(e.target.checked)}
                    />
                    <span>Chamadas</span>
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={consentAuto}
                      onChange={(e) => setConsentAuto(e.target.checked)}
                    />
                    <span>Autónomo</span>
                  </label>
                  <label className="flex items-center gap-1 text-[#C2410C] dark:text-[#FB923C]">
                    <input
                      type="checkbox"
                      checked={consentOptOut}
                      onChange={(e) => setConsentOptOut(e.target.checked)}
                    />
                    <span>Opt-out</span>
                  </label>
                </div>
              </div>
              <button
                type="button"
                disabled={busy || !consentPhone.trim()}
                onClick={() =>
                  void runAction(async () => {
                    await saveCommConsent({
                      organizationId,
                      userId,
                      productScope,
                      phoneE164: consentPhone.trim(),
                      allowWhatsapp: consentWa,
                      allowCalls: consentCalls,
                      allowAutonomousOutreach: consentAuto,
                      optedOut: consentOptOut,
                    });
                    setConsentPhone('');
                    setFeedback({ type: 'ok', text: 'Consentimento registado.' });
                  })
                }
                className="mt-2.5 min-h-[34px] cursor-pointer rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                Registar consentimento
              </button>
            </section>

            {/* Templates WhatsApp + Canais */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 text-xs dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Templates WhatsApp ({snapshot.templates.length}) & Números dedicados ({snapshot.channels.length})
              </h2>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="Nome do template"
                  className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
                <select
                  value={tplCategory}
                  onChange={(e) =>
                    setTplCategory(e.target.value as 'utility' | 'marketing' | 'authentication')
                  }
                  className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="utility">Utilitário</option>
                  <option value="marketing">Marketing</option>
                  <option value="authentication">Autenticação</option>
                </select>
                <input
                  type="text"
                  value={tplSid}
                  onChange={(e) => setTplSid(e.target.value)}
                  placeholder="Twilio ContentSid (opcional)"
                  className="font-mono-num min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
              </div>
              <textarea
                rows={2}
                value={tplBody}
                onChange={(e) => setTplBody(e.target.value)}
                className="mt-2 w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 py-1.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
              />
              <button
                type="button"
                disabled={busy || !tplName.trim()}
                onClick={() =>
                  void runAction(async () => {
                    await saveCommTemplate({
                      organizationId,
                      userId,
                      productScope,
                      name: tplName.trim(),
                      category: tplCategory,
                      language: 'pt_PT',
                      twilioContentSid: tplSid.trim() || undefined,
                      bodyTemplate: tplBody,
                      approvalStatus: 'approved',
                    });
                    setTplName('');
                    setFeedback({ type: 'ok', text: 'Template salvo.' });
                  })
                }
                className="mt-2 min-h-[34px] cursor-pointer rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                Adicionar template aprovado
              </button>

              <div className="mt-3 grid gap-2 border-t border-[#6a381f]/15 pt-3 sm:grid-cols-3 dark:border-[#ffffb3]/15">
                <select
                  value={chnType}
                  onChange={(e) => setChnType(e.target.value as CommChannelType)}
                  className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <option value="whatsapp">Número WhatsApp</option>
                  <option value="voice">Número Voz</option>
                </select>
                <input
                  type="text"
                  value={chnName}
                  onChange={(e) => setChnName(e.target.value)}
                  placeholder="Rótulo do canal"
                  className="min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
                <input
                  type="text"
                  value={chnPhone}
                  onChange={(e) => setChnPhone(e.target.value)}
                  placeholder="+244923..."
                  className="font-mono-num min-h-[34px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
              </div>
              <button
                type="button"
                disabled={busy || !chnPhone.trim()}
                onClick={() =>
                  void runAction(async () => {
                    await saveCommChannel({
                      organizationId,
                      userId,
                      productScope,
                      channelType: chnType,
                      displayName: chnName.trim() || 'Canal CRM',
                      phoneNumberE164: chnPhone.trim(),
                      isActive: true,
                    });
                    setChnPhone('');
                    setFeedback({ type: 'ok', text: `Número associado exclusivamente a ${productScope}.` });
                  })
                }
                className="mt-2 min-h-[34px] cursor-pointer rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-xs font-semibold text-[#6a381f] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                Associar número Twilio a {productScope}
              </button>
            </section>
          </div>
        </div>
      )}

      {/* TAB 7: CUSTOS E UTILIZAÇÃO */}
      {tab === 'custos' && snapshot && (
        <div className="mt-4 space-y-4">
          <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Consumo e custos estimados por agente ({productScope})
              </h2>
              <span className="font-mono-num inline-flex items-center gap-1 text-xs font-semibold text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Total minutos de voz: {Math.round((metrics?.totalCallSeconds ?? 0) / 60)} min (
                {metrics?.totalCallSeconds ?? 0}s)
              </span>
            </div>

            {usageByAgent.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                Sem utilização registada neste CRM ainda.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#6a381f]/20 text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/75">
                      <th className="py-2 pr-3">Agente / Origem</th>
                      <th className="py-2 pr-3">Operações</th>
                      <th className="py-2 pr-3">Duração Voz (s)</th>
                      <th className="py-2 pr-3">Tokens IA</th>
                      <th className="py-2">Custo Estimado (USD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                    {usageByAgent.map((row) => (
                      <tr key={row.agentId}>
                        <td className="py-2 pr-3 font-semibold">
                          {AGENT_NAMES[row.agentId as AgentId] || row.agentId}
                        </td>
                        <td className="font-mono-num py-2 pr-3">{row.units}</td>
                        <td className="font-mono-num py-2 pr-3">{row.seconds}</td>
                        <td className="font-mono-num py-2 pr-3">{row.tokens}</td>
                        <td className="font-mono-num py-2 font-bold">
                          ${row.costUsd.toFixed(6)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
