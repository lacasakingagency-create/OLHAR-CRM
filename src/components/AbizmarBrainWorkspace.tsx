import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Brain,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Database,
  History,
  LayoutGrid,
  Menu,
  MessageSquarePlus,
  PanelRightClose,
  PanelRightOpen,
  PhoneCall,
  Plug,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  CrmSettings,
  Lead,
  OrganizationSummary,
  ViewMode,
} from '../types/crm';
import type { EnterpriseStructureSnapshot } from '../types/enterprise';
import type { AgentId, CrmAiMutation } from '../features/ai/types/ai';
import { AiWorkspace } from '../features/ai/components/AiWorkspace';
import { CommunicationCenter } from '../features/communication/components/CommunicationCenter';
import { AbizmarBoardWorkspace } from '../features/board/components/AbizmarBoardWorkspace';
import { fetchCommunicationState } from '../features/communication/services/communicationClient';
import type { CommunicationIntegrationStatus } from '../features/communication/types/communication';
import {
  formatCurrency,
  getActionTiming,
  isTerminalStage,
} from '../utils/crmHelpers';

export type BrainSection =
  | 'chat'
  | 'history'
  | 'agents'
  | 'communication'
  | 'knowledge'
  | 'board'
  | 'tasks'
  | 'analytics'
  | 'settings';

interface AbizmarBrainWorkspaceProps {
  authUser: AuthUser;
  activeOrg: OrganizationSummary | null;
  leads: Lead[];
  settings: CrmSettings;
  enterpriseStructure: EnterpriseStructureSnapshot;
  isSupabaseClientConfigured: boolean;
  initialSection?: BrainSection;
  onSelectLead: (leadId: string) => void;
  onCreateLead?: (lead: Lead) => Promise<{ ok: boolean; error?: string }>;
  onApplyCrmMutations?: (mutations: CrmAiMutation[]) => void;
  onOpenConnectTools: () => void;
  onNavigateView: (view: ViewMode) => void;
}

const BRAIN_NAV_ITEMS: {
  id: BrainSection;
  label: string;
  icon: typeof Brain;
  description: string;
}[] = [
  {
    id: 'chat',
    label: 'Novo chat',
    icon: MessageSquarePlus,
    description: 'Conversa central com o ABIZMAR BRAIN',
  },
  {
    id: 'history',
    label: 'Histórico de conversas',
    icon: History,
    description: 'Aceda às sessões anteriores',
  },
  {
    id: 'agents',
    label: 'Agentes IA',
    icon: Bot,
    description: 'Todos os 9 agentes especializados',
  },
  {
    id: 'communication',
    label: 'Comunicação',
    icon: PhoneCall,
    description: 'WhatsApp, Voz e Caixa de entrada',
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    icon: BookOpen,
    description: 'Base de conhecimento da empresa',
  },
  {
    id: 'board',
    label: 'BOARD',
    icon: LayoutGrid,
    description: 'Whiteboard colaborativo infinito',
  },
  {
    id: 'tasks',
    label: 'Tarefas e execuções',
    icon: Activity,
    description: 'Prioridades CRM e auditoria IA',
  },
  {
    id: 'analytics',
    label: 'Projetos e análises',
    icon: BarChart3,
    description: 'Indicadores reais e leitura estratégica',
  },
  {
    id: 'settings',
    label: 'Configurações do BRAIN',
    icon: Settings,
    description: 'Provedores e estado das ligações',
  },
];

const QUICK_COMMANDS: {
  label: string;
  prompt: string;
  agentId?: AgentId;
}[] = [
  {
    label: 'Leads sem resposta',
    prompt: 'Mostra os leads que ainda não receberam resposta e prioriza os mais urgentes.',
    agentId: 'olhar-sales',
  },
  {
    label: 'Vendas desta semana',
    prompt: 'Analisa as vendas e o funil desta semana com base nos dados reais do CRM.',
    agentId: 'olhar-intelligence',
  },
  {
    label: 'Tarefa comercial',
    prompt: 'Organiza uma lista prática de tarefas prioritárias para o agente comercial acompanhar hoje.',
    agentId: 'olhar-management',
  },
  {
    label: 'Conversas pendentes',
    prompt: 'Mostra o estado do atendimento e que conversas precisam de intervenção humana.',
    agentId: 'olhar-support',
  },
];

export function AbizmarBrainWorkspace({
  authUser,
  activeOrg,
  leads,
  settings,
  enterpriseStructure,
  isSupabaseClientConfigured,
  initialSection = 'chat',
  onSelectLead,
  onCreateLead,
  onApplyCrmMutations,
  onOpenConnectTools,
  onNavigateView,
}: AbizmarBrainWorkspaceProps) {
  const organizationId =
    activeOrg?.id ||
    authUser.activeOrganizationId ||
    (isSupabaseClientConfigured ? '' : `user-${authUser.id}`);

  const [section, setSection] = useState<BrainSection>(initialSection);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [contextOpen, setContextOpen] = useState(true);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const [pendingBoardPrompt, setPendingBoardPrompt] = useState<string | null>(null);
  const [prefillPrompt, setPrefillPrompt] = useState<{
    id: number;
    text: string;
    agentId?: AgentId;
  } | null>(null);
  const [activeAgent, setActiveAgent] = useState<{
    id: AgentId;
    name: string;
    specialty: string;
  } | null>(null);
  const [knowledgeQuery, setKnowledgeQuery] = useState('');
  const [integrationStatus, setIntegrationStatus] =
    useState<CommunicationIntegrationStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const refreshProvidersStatus = useCallback(async () => {
    if (!organizationId || !authUser.id) return;
    setCheckingStatus(true);
    try {
      const snap = await fetchCommunicationState({
        organizationId,
        userId: authUser.id,
      });
      setIntegrationStatus(snap.integrationStatus || null);
    } catch {
      setIntegrationStatus(null);
    } finally {
      setCheckingStatus(false);
    }
  }, [organizationId, authUser.id]);

  useEffect(() => {
    void refreshProvidersStatus();
  }, [refreshProvidersStatus]);

  // Live metrics calculated from real CRM data (zero mocks)
  const realStats = useMemo(() => {
    const now = Date.now();
    let activePipeline = 0;
    let wonTotal = 0;
    let wonCount = 0;
    let noResponseCount = 0;
    let overdueCount = 0;
    let todayCount = 0;
    const urgentLeads: Lead[] = [];

    for (const lead of leads) {
      const val = lead.estimatedValue || 0;
      if (lead.stage === 'Ganho') {
        wonTotal += val;
        wonCount += 1;
      } else if (!isTerminalStage(lead.stage)) {
        activePipeline += val;
        if (lead.events.length === 0) {
          noResponseCount += 1;
        }
        const timing = getActionTiming(lead.next, now);
        if (timing === 'overdue') {
          overdueCount += 1;
          urgentLeads.push(lead);
        } else if (timing === 'today') {
          todayCount += 1;
          urgentLeads.push(lead);
        }
      }
    }

    const conversionRate =
      leads.length > 0 ? Math.round((wonCount / leads.length) * 100) : 0;

    return {
      totalLeads: leads.length,
      activePipeline,
      wonTotal,
      wonCount,
      conversionRate,
      noResponseCount,
      overdueCount,
      todayCount,
      urgentLeads: urgentLeads
        .sort((a, b) => (a.next?.t || 0) - (b.next?.t || 0))
        .slice(0, 6),
    };
  }, [leads]);

  const knowledgeItems = useMemo(() => {
    const q = knowledgeQuery.trim().toLowerCase();
    const items: {
      id: string;
      category: string;
      title: string;
      detail: string;
      prompt: string;
    }[] = [
      {
        id: 'org-profile',
        category: 'Empresa',
        title: activeOrg?.name || 'Organização Ativa',
        detail: `Moeda base: ${settings.currencySymbol} · ${enterpriseStructure.companies.length} empresa(s) · ${enterpriseStructure.branches.length} filial(ais) · ${enterpriseStructure.departments.length} departamento(s) · ${enterpriseStructure.teams.length} equipa(s).`,
        prompt:
          'Resume a estrutura organizacional atual da empresa e sugere prioridades comerciais por filial.',
      },
      {
        id: 'whatsapp-template',
        category: 'Playbook WhatsApp',
        title: 'Modelo oficial de abordagem',
        detail: settings.whatsappTemplate,
        prompt:
          'Revê o nosso modelo oficial de mensagem WhatsApp e propõe 3 variações persuasivas para prospecção.',
      },
      ...settings.products.map((prod, idx) => ({
        id: `prod-${idx}`,
        category: 'Produto / Serviço',
        title: prod,
        detail: `${leads.filter((l) => l.product === prod).length} lead(s) associados no CRM.`,
        prompt: `Prepara um guião comercial e objeções frequentes para o produto "${prod}" com base nos leads atuais.`,
      })),
      ...enterpriseStructure.branches.map((branch) => ({
        id: `branch-${branch.id}`,
        category: 'Filial',
        title: branch.name,
        detail: branch.city
          ? `Localização: ${branch.city}`
          : 'Unidade operacional registada no CRM.',
        prompt: `Analisa o desempenho comercial e os próximos passos recomendados para a filial "${branch.name}".`,
      })),
    ];

    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.detail.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [
    activeOrg?.name,
    enterpriseStructure.branches,
    enterpriseStructure.companies.length,
    enterpriseStructure.departments.length,
    enterpriseStructure.teams.length,
    knowledgeQuery,
    leads,
    settings.currencySymbol,
    settings.products,
    settings.whatsappTemplate,
  ]);

  const handleSelectNav = (next: BrainSection) => {
    setSidebarOpenMobile(false);
    if (next === 'chat') {
      setNewChatNonce((n) => n + 1);
      setSection('chat');
      return;
    }
    setSection(next);
    if (next === 'settings') {
      void refreshProvidersStatus();
    }
  };

  const launchPrompt = (text: string, agentId?: AgentId) => {
    setPrefillPrompt({ id: Date.now(), text, agentId });
    setSection('chat');
    setSidebarOpenMobile(false);
  };

  const aiControlledTab =
    section === 'agents'
      ? 'agents'
      : section === 'tasks'
        ? 'audit'
        : 'chat';

  const isAiSection =
    section === 'chat' ||
    section === 'history' ||
    section === 'agents' ||
    section === 'tasks';

  const activeProviderNames = [
    integrationStatus?.geminiFallbackConfigured ? 'Gemini' : null,
    integrationStatus?.claudeApiConfigured ? 'Claude' : null,
    integrationStatus?.openaiApiConfigured ? 'OpenAI' : null,
  ].filter((x): x is string => Boolean(x));

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#f9f8a4] text-[#6a381f] dark:bg-[#24140b] dark:text-[#ffffb3]">
      <div className="space-y-4 p-3.5">
        {/* Brand Badge */}
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2.5">
            <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#6a381f] text-[#ffffb3] shadow-sm dark:bg-[#ffffb3] dark:text-[#6a381f]">
              <Brain className="h-5 w-5" aria-hidden="true" />
              <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#f9f8a4] bg-emerald-500 dark:border-[#24140b]" />
            </span>
            <div className="min-w-0">
              <p className="font-display text-sm font-extrabold tracking-tight leading-none">
                ABIZMAR BRAIN
              </p>
              <p className="mt-0.5 truncate text-[10px] font-medium opacity-70">
                Central Inteligente
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSidebarOpenMobile(false)}
            aria-label="Fechar barra lateral"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6a381f]/10 lg:hidden dark:hover:bg-[#ffffb3]/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation List */}
        <nav aria-label="Navegação ABIZMAR BRAIN" className="space-y-1">
          {BRAIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isPrimaryNewChat = item.id === 'chat';
            const isActive =
              section === item.id ||
              (item.id === 'chat' && section === 'chat');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`group flex min-h-[40px] w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-all ${
                  isPrimaryNewChat
                    ? 'mb-2 bg-[#6a381f] text-[#ffffb3] shadow-sm hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]'
                    : isActive
                      ? 'bg-[#6a381f]/15 font-bold text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]'
                      : 'text-[#6a381f]/80 hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.id === 'tasks' && realStats.overdueCount > 0 && (
                  <span className="rounded-full bg-[#C2410C] px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-white">
                    {realStats.overdueCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Footer Org Info */}
      <div className="border-t border-[#6a381f]/15 p-3.5 text-[11px] dark:border-[#ffffb3]/15">
        <p className="truncate font-bold">{activeOrg?.name || 'ABIZMAR'}</p>
        <p className="truncate opacity-70">
          {authUser.name} ·{' '}
          {activeProviderNames.length > 0
            ? activeProviderNames.join(' + ')
            : 'Motor padrão / servidor'}
        </p>
      </div>
    </div>
  );

  return (
    <main
      aria-label="ABIZMAR BRAIN"
      className={`mx-auto px-2 pt-3 pb-24 sm:px-4 md:pb-8 ${
        section === 'board' ? 'max-w-full' : 'max-w-[1600px]'
      }`}
    >
      <div className="flex min-h-[calc(100dvh-148px)] overflow-hidden rounded-2xl border border-[#6a381f]/25 bg-[#f4f49e]/60 shadow-sm dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
        {/* Desktop Left Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-[#6a381f]/20 lg:block dark:border-[#ffffb3]/15">
          {sidebarContent}
        </aside>

        {/* Mobile Left Sidebar Drawer */}
        {sidebarOpenMobile && (
          <div
            className="fixed inset-0 z-50 flex bg-[#1a0e08]/60 lg:hidden"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSidebarOpenMobile(false);
            }}
          >
            <aside className="h-full w-72 max-w-[85vw] shadow-2xl">
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Center Main Workspace */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Inner Top Bar */}
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#6a381f]/15 bg-[#ffffb3]/90 px-4 py-2.5 dark:border-[#ffffb3]/15 dark:bg-[#24140b]/90">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setSidebarOpenMobile(true)}
                aria-label="Abrir menu do ABIZMAR BRAIN"
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] lg:hidden dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="min-w-0">
                <h1 className="font-display truncate text-sm font-extrabold sm:text-base">
                  {section === 'chat'
                    ? 'Conversação — ABIZMAR BRAIN'
                    : section === 'history'
                      ? 'Histórico de conversas'
                      : section === 'agents'
                        ? 'Agentes IA (9 especialistas)'
                        : section === 'communication'
                          ? 'Comunicação Empresarial'
                          : section === 'knowledge'
                            ? 'ABIZMAR KNOWLEDGE'
                            : section === 'board'
                              ? 'ABIZMAR BOARD — Whiteboard Inteligente'
                              : section === 'tasks'
                                ? 'Tarefas e Execuções'
                                : section === 'analytics'
                                  ? 'Projetos e Análises'
                                  : 'Configurações do BRAIN'}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {section === 'chat' && (
                <button
                  type="button"
                  onClick={() => {
                    setPendingBoardPrompt('open');
                    setSection('board');
                  }}
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-[11px] font-bold hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Abrir BOARD</span>
                </button>
              )}
              {section !== 'board' && (
                <button
                  type="button"
                  onClick={() => setContextOpen((v) => !v)}
                  aria-label={contextOpen ? 'Ocultar painel de contexto' : 'Mostrar painel de contexto'}
                  className="hidden min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/20 bg-[#f4f49e]/70 px-2.5 text-[11px] font-semibold hover:bg-[#eae88e] xl:inline-flex dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:hover:bg-[#2f1b0f]"
                >
                  {contextOpen ? (
                    <PanelRightClose className="h-3.5 w-3.5" />
                  ) : (
                    <PanelRightOpen className="h-3.5 w-3.5" />
                  )}
                  <span>Contexto</span>
                </button>
              )}
            </div>
          </header>

          {/* Center Body */}
          <div className={section === 'board' ? 'flex-1 overflow-hidden p-2' : 'flex-1 overflow-y-auto p-3 sm:p-4'}>
            {/* Quick command pills when in chat */}
            {(section === 'chat' || section === 'history') && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                {QUICK_COMMANDS.map((cmd) => (
                  <button
                    key={cmd.label}
                    type="button"
                    onClick={() => launchPrompt(cmd.prompt, cmd.agentId)}
                    className="inline-flex min-h-[30px] cursor-pointer items-center gap-1.5 rounded-full border border-[#6a381f]/20 bg-[#ffffb3] px-3 text-[11px] font-semibold transition-colors hover:bg-[#6a381f] hover:text-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:hover:bg-[#ffffb3] dark:hover:text-[#6a381f]"
                  >
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{cmd.label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Tasks summary bar above AI audit logs when in tasks */}
            {section === 'tasks' && realStats.urgentLeads.length > 0 && (
              <section className="mb-4 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h2 className="font-display mb-2.5 flex items-center gap-2 text-sm font-extrabold">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Ações comerciais prioritárias ({realStats.overdueCount} atrasadas ·{' '}
                    {realStats.todayCount} hoje)
                  </span>
                </h2>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {realStats.urgentLeads.map((lead) => (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => onSelectLead(lead.id)}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/60 px-3 py-2 text-left text-xs transition-colors hover:bg-[#eae88e] dark:border-[#ffffb3]/15 dark:bg-[#1a0e08] dark:hover:bg-[#2f1b0f]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold">{lead.name}</p>
                        <p className="truncate text-[11px] opacity-75">
                          {lead.next?.label || lead.stage}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 opacity-60" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Real Embedded AiWorkspace (chat, history, agents, audit/tasks) */}
            {isAiSection && (
              <AiWorkspace
                authUser={authUser}
                organizationId={activeOrg?.id}
                leads={leads}
                settings={settings}
                activeView="brain"
                isSupabaseClientConfigured={isSupabaseClientConfigured}
                onApplyCrmMutations={onApplyCrmMutations}
                embeddedInBrain
                controlledTab={aiControlledTab}
                newChatNonce={newChatNonce}
                prefillPrompt={prefillPrompt}
                onActiveAgentChange={setActiveAgent}
                onTabChange={(nextTab) => {
                  if (nextTab === 'agents') setSection('agents');
                  else if (nextTab === 'audit') setSection('tasks');
                  else setSection('chat');
                }}
              />
            )}

            {/* Real Embedded CommunicationCenter */}
            {section === 'communication' && (
              <CommunicationCenter
                authUser={authUser}
                organizationId={activeOrg?.id}
                leads={leads}
                embeddedInBrain
              />
            )}

            {/* ABIZMAR BOARD — Infinite Collaborative Whiteboard */}
            {section === 'board' && (
              <AbizmarBoardWorkspace
                authUser={authUser}
                activeOrg={activeOrg}
                organizationId={organizationId}
                leads={leads}
                settings={settings}
                enterpriseStructure={enterpriseStructure}
                onCreateLead={onCreateLead}
                pendingBrainPrompt={pendingBoardPrompt}
                onClearPendingBrainPrompt={() => setPendingBoardPrompt(null)}
              />
            )}

            {/* ABIZMAR KNOWLEDGE (Live CRM Knowledge Hub) */}
            {section === 'knowledge' && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                  <div>
                    <h2 className="font-display text-base font-extrabold">
                      Fontes de conhecimento ativas
                    </h2>
                    <p className="text-xs opacity-75">
                      Dados reais extraídos da empresa, produtos, filiais e modelos comerciais do CRM.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
                    <input
                      type="text"
                      value={knowledgeQuery}
                      onChange={(e) => setKnowledgeQuery(e.target.value)}
                      placeholder="Pesquisar no Knowledge..."
                      className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 pr-3 pl-8 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    />
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {knowledgeItems.map((item) => (
                    <article
                      key={item.id}
                      className="flex flex-col justify-between rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    >
                      <div>
                        <span className="inline-block rounded-md bg-[#f4f49e] px-2 py-0.5 text-[10px] font-bold uppercase dark:bg-[#2f1b0f]">
                          {item.category}
                        </span>
                        <h3 className="font-display mt-2 text-sm font-extrabold">
                          {item.title}
                        </h3>
                        <p className="mt-1 text-xs leading-relaxed opacity-80">
                          {item.detail}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => launchPrompt(item.prompt, 'olhar-intelligence')}
                        className="mt-3 inline-flex cursor-pointer items-center gap-1.5 self-start text-xs font-bold underline underline-offset-2 hover:opacity-80"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Consultar com o BRAIN</span>
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Projetos e Análises */}
            {section === 'analytics' && (
              <section className="space-y-4">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                    <p className="text-[11px] font-semibold uppercase opacity-70">Leads no CRM</p>
                    <p className="mt-1 font-mono-num text-2xl font-extrabold">
                      {realStats.totalLeads}
                    </p>
                    <p className="text-[11px] opacity-70">
                      {realStats.noResponseCount} sem resposta registada
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                    <p className="text-[11px] font-semibold uppercase opacity-70">Pipeline Ativo</p>
                    <p className="mt-1 font-mono-num text-xl font-extrabold">
                      {formatCurrency(realStats.activePipeline, settings.currencySymbol)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                    <p className="text-[11px] font-semibold uppercase opacity-70">Vendas Ganhas</p>
                    <p className="mt-1 font-mono-num text-xl font-extrabold text-[#15803D] dark:text-[#4CC38A]">
                      {formatCurrency(realStats.wonTotal, settings.currencySymbol)}
                    </p>
                    <p className="text-[11px] opacity-70">
                      {realStats.wonCount} negócio(s) · {realStats.conversionRate}% conversão
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                    <p className="text-[11px] font-semibold uppercase opacity-70">Urgências</p>
                    <p className="mt-1 font-mono-num text-2xl font-extrabold text-[#C2410C] dark:text-[#FB923C]">
                      {realStats.overdueCount}
                    </p>
                    <p className="text-[11px] opacity-70">
                      {realStats.todayCount} marcada(s) para hoje
                    </p>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {[
                    {
                      title: 'Diagnóstico do Funil Comercial',
                      desc: 'Avalia gargalos entre etapas, leads parados e ações para acelerar fecho.',
                      prompt:
                        'Faz um diagnóstico executivo completo do funil comercial atual com recomendações práticas.',
                      agentId: 'olhar-intelligence' as AgentId,
                    },
                    {
                      title: 'Plano de Metas e Receita',
                      desc: 'Projeta ações comerciais prioritárias para aproximar a equipa das metas do mês.',
                      prompt:
                        'Analisa o pipeline atual e propõe um plano de ação para maximizar fechos e receita este mês.',
                      agentId: 'olhar-finance' as AgentId,
                    },
                    {
                      title: 'Estratégia de Prospecção',
                      desc: 'Sugere abordagens e cadências com base nos leads sem resposta.',
                      prompt:
                        'Prepara uma cadência de prospecção eficaz para recuperar os leads sem resposta do CRM.',
                      agentId: 'olhar-prospecting' as AgentId,
                    },
                    {
                      title: 'Eficiência de Atendimento',
                      desc: 'Analisa oportunidades de melhoria na comunicação e encaminhamento humano.',
                      prompt:
                        'Identifica prioridades no atendimento e sugere melhorias no fluxo entre IA e equipa humana.',
                      agentId: 'olhar-support' as AgentId,
                    },
                  ].map((card) => (
                    <article
                      key={card.title}
                      className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    >
                      <h3 className="font-display text-sm font-extrabold">{card.title}</h3>
                      <p className="mt-1 text-xs opacity-75">{card.desc}</p>
                      <button
                        type="button"
                        onClick={() => launchPrompt(card.prompt, card.agentId)}
                        className="mt-3 inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                      >
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Executar análise no BRAIN</span>
                      </button>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Configurações do BRAIN */}
            {section === 'settings' && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" />
                    <div>
                      <h2 className="font-display text-base font-extrabold">
                        Motor e Integrações do ABIZMAR BRAIN
                      </h2>
                      <p className="text-xs opacity-75">
                        Todas as chaves de IA e comunicação permanecem seguras exclusivamente no servidor.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void refreshProvidersStatus();
                      }}
                      disabled={checkingStatus}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 text-xs font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`}
                      />
                      <span>Atualizar</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenConnectTools}
                      className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                    >
                      <Plug className="h-3.5 w-3.5" />
                      <span>Conectar ferramentas</span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {[
                    {
                      name: 'Google Gemini AI',
                      ok: Boolean(integrationStatus?.geminiFallbackConfigured),
                    },
                    {
                      name: 'Anthropic Claude',
                      ok: Boolean(integrationStatus?.claudeApiConfigured),
                    },
                    {
                      name: 'OpenAI',
                      ok: Boolean(integrationStatus?.openaiApiConfigured),
                    },
                    {
                      name: 'WhatsApp Twilio',
                      ok: Boolean(integrationStatus?.twilioWhatsappConfigured),
                    },
                    {
                      name: 'Voz Twilio',
                      ok: Boolean(integrationStatus?.twilioVoiceConfigured),
                    },
                    {
                      name: 'Supabase PostgreSQL',
                      ok: Boolean(
                        isSupabaseClientConfigured ||
                          integrationStatus?.supabasePersistenceConfigured,
                      ),
                    },
                  ].map((prov) => (
                    <div
                      key={prov.name}
                      className="flex items-center justify-between rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
                    >
                      <span className="text-xs font-bold">{prov.name}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          prov.ok
                            ? 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                            : 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'
                        }`}
                      >
                        {prov.ok && <CheckCircle2 className="h-3 w-3" />}
                        {prov.ok ? 'Ativo' : 'Pendente'}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Right Context Pane */}
        {contextOpen && section !== 'board' && (
          <aside
            aria-label="Contexto do ABIZMAR BRAIN"
            className="hidden w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-[#6a381f]/20 bg-[#f9f8a4]/85 p-4 xl:flex dark:border-[#ffffb3]/15 dark:bg-[#24140b]/85"
          >
            {/* Active Agent */}
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <p className="text-[10px] font-bold uppercase tracking-wider opacity-65">
                Agente ativo
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                  <Bot className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-extrabold">
                    {activeAgent?.name || 'Abizmar Orquestrador'}
                  </p>
                  <p className="truncate text-[10px] opacity-70">
                    {activeAgent?.specialty || 'Coordenação Central Multi-Agente'}
                  </p>
                </div>
              </div>
            </div>

            {/* Company Snapshot */}
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3 space-y-2 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <p className="text-[10px] font-bold uppercase tracking-wider opacity-65">
                Contexto da empresa
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-[#f4f49e]/60 p-2 dark:bg-[#24140b]">
                  <span className="flex items-center gap-1 text-[10px] opacity-70">
                    <Users className="h-3 w-3" /> Leads
                  </span>
                  <span className="font-mono-num font-extrabold">
                    {realStats.totalLeads}
                  </span>
                </div>
                <div className="rounded-lg bg-[#f4f49e]/60 p-2 dark:bg-[#24140b]">
                  <span className="flex items-center gap-1 text-[10px] opacity-70">
                    <Clock className="h-3 w-3" /> Urgentes
                  </span>
                  <span className="font-mono-num font-extrabold text-[#C2410C] dark:text-[#FB923C]">
                    {realStats.overdueCount}
                  </span>
                </div>
                <div className="rounded-lg bg-[#f4f49e]/60 p-2 dark:bg-[#24140b]">
                  <span className="flex items-center gap-1 text-[10px] opacity-70">
                    <Building2 className="h-3 w-3" /> Filiais
                  </span>
                  <span className="font-mono-num font-extrabold">
                    {enterpriseStructure.branches.length}
                  </span>
                </div>
                <div className="rounded-lg bg-[#f4f49e]/60 p-2 dark:bg-[#24140b]">
                  <span className="flex items-center gap-1 text-[10px] opacity-70">
                    <Target className="h-3 w-3" /> Conversão
                  </span>
                  <span className="font-mono-num font-extrabold">
                    {realStats.conversionRate}%
                  </span>
                </div>
              </div>
            </div>

            {/* Priority Tasks */}
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3 space-y-2 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <p className="text-[10px] font-bold uppercase tracking-wider opacity-65">
                Prioridades do CRM
              </p>
              {realStats.urgentLeads.length === 0 ? (
                <p className="text-[11px] opacity-70">
                  Sem tarefas em atraso neste momento.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {realStats.urgentLeads.slice(0, 3).map((lead) => (
                    <li key={lead.id}>
                      <button
                        type="button"
                        onClick={() => onSelectLead(lead.id)}
                        className="w-full cursor-pointer rounded-lg bg-[#f4f49e]/55 px-2.5 py-1.5 text-left text-[11px] hover:bg-[#eae88e] dark:bg-[#24140b] dark:hover:bg-[#2f1b0f]"
                      >
                        <p className="truncate font-bold">{lead.name}</p>
                        <p className="truncate opacity-70">
                          {lead.next?.label || lead.stage}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Connected Data Sources */}
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3 space-y-2 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider opacity-65">
                <Database className="h-3 w-3" /> Fontes ativas
              </p>
              <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                {['CRM', 'Funil', 'Agenda', 'Metas', 'Comunicação', 'Knowledge'].map(
                  (src) => (
                    <span
                      key={src}
                      className="rounded-md bg-[#f4f49e] px-2 py-0.5 dark:bg-[#24140b]"
                    >
                      {src}
                    </span>
                  ),
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigateView('metas')}
                className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold underline underline-offset-2 opacity-85 hover:opacity-100"
              >
                <span>Abrir Metas e Faturamento</span>
                <ChevronRight className="h-3 w-3" />
              </button>
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
