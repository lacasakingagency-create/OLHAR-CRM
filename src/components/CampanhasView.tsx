import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Calendar,
  CheckCircle2,
  Copy,
  Globe,
  Layers,
  Mail,
  Megaphone,
  MessageCircle,
  Pause,
  Pencil,
  Phone,
  Play,
  Plug,
  Plus,
  Share2,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import type { CrmSettings, Lead, Stage } from '../types/crm';
import { STAGES } from '../data/initialData';
import { formatCurrency } from '../utils/crmHelpers';
import { fetchCommunicationState } from '../features/communication/services/communicationClient';
import type { CommunicationIntegrationStatus } from '../features/communication/types/communication';
import {
  getToolDefinition,
  loadToolConnections,
  removeToolConnection,
  resolveToolDisplayState,
  saveToolConnection,
  type SavedToolConnection,
  type ToolConnectionsMap,
  type ToolId,
} from '../features/integrations/toolConnections';
import { ToolConnectModal } from './ToolConnectModal';

export type CampaignChannel =
  | 'whatsapp'
  | 'email'
  | 'meta_ads'
  | 'google_ads'
  | 'tiktok_ads'
  | 'linkedin_ads'
  | 'telefone_sms'
  | 'redes_sociais'
  | 'presencial'
  | 'multicanal';

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'active'
  | 'paused'
  | 'completed';

export type CampaignAudienceMode = 'all' | 'stage' | 'product';

export interface CampaignRecord {
  id: string;
  name: string;
  channel: CampaignChannel;
  status: CampaignStatus;
  objective: string;
  messageTemplate: string;
  audienceMode: CampaignAudienceMode;
  audienceStage?: Stage;
  audienceProduct?: string;
  estimatedReach: number;
  budget: number;
  startDate: string;
  endDate: string;
  linkedToolId?: ToolId;
  connectedAccountLabel?: string;
  createdAt: number;
  updatedAt: number;
}

interface CampanhasViewProps {
  leads: Lead[];
  settings: CrmSettings;
  storageScope: string;
  organizationId?: string;
  userId?: string;
  onOpenConnectTool?: (toolId: ToolId) => void;
}

const CHANNEL_META: Record<
  CampaignChannel,
  {
    label: string;
    description: string;
    icon: typeof MessageCircle;
    badgeClass: string;
    toolId?: ToolId;
  }
> = {
  whatsapp: {
    label: 'WhatsApp',
    description: 'Broadcast assistido, acompanhamento e mensagens diretas.',
    icon: MessageCircle,
    toolId: 'whatsapp',
    badgeClass:
      'bg-[#E2F4EC] text-[#166534] border-[#15803D]/25 dark:bg-[#14352A] dark:text-[#4CC38A]',
  },
  email: {
    label: 'Email',
    description: 'Sequências institucionais, propostas e newsletters.',
    icon: Mail,
    toolId: 'gmail',
    badgeClass:
      'bg-[#E0F2FE] text-[#075985] border-[#0284C7]/25 dark:bg-[#0C2A3E] dark:text-[#7DD3FC]',
  },
  meta_ads: {
    label: 'Meta Ads',
    description: 'Campanhas pagas no Facebook e Instagram (captação e conversão).',
    icon: Share2,
    toolId: 'meta_ads',
    badgeClass:
      'bg-[#F3E8FF] text-[#6B21A8] border-[#9333EA]/25 dark:bg-[#2E1042] dark:text-[#D8B4FE]',
  },
  google_ads: {
    label: 'Google Ads',
    description: 'Pesquisa, Display e YouTube ligados às metas do CRM.',
    icon: Globe,
    toolId: 'google_ads',
    badgeClass:
      'bg-[#DBEAFE] text-[#1E40AF] border-[#2563EB]/25 dark:bg-[#10264A] dark:text-[#93C5FD]',
  },
  tiktok_ads: {
    label: 'TikTok Ads',
    description: 'Vídeo curto, alcance e geração de leads no TikTok for Business.',
    icon: Video,
    toolId: 'tiktok_ads',
    badgeClass:
      'bg-[#FFE4E6] text-[#9F1239] border-[#E11D48]/25 dark:bg-[#3B101E] dark:text-[#FDA4AF]',
  },
  linkedin_ads: {
    label: 'LinkedIn Ads',
    description: 'Campanhas B2B segmentadas por cargo, setor e decisores.',
    icon: Briefcase,
    toolId: 'linkedin_ads',
    badgeClass:
      'bg-[#E0E7FF] text-[#3730A3] border-[#4F46E5]/25 dark:bg-[#1B1D47] dark:text-[#A5B4FC]',
  },
  telefone_sms: {
    label: 'Telefone / VoIP',
    description: 'Roteiros de prospecção ativa e follow-ups por chamada.',
    icon: Phone,
    toolId: 'twilio_voice',
    badgeClass:
      'bg-[#FEF3C7] text-[#92400E] border-[#D97706]/25 dark:bg-[#3A280A] dark:text-[#FCD34D]',
  },
  redes_sociais: {
    label: 'Redes Sociais',
    description: 'Instagram, LinkedIn, Facebook e captação paga (legado).',
    icon: Share2,
    toolId: 'meta_ads',
    badgeClass:
      'bg-[#F3E8FF] text-[#6B21A8] border-[#9333EA]/25 dark:bg-[#2E1042] dark:text-[#D8B4FE]',
  },
  presencial: {
    label: 'Presencial / Evento',
    description: 'Visitas comerciais, feiras, demonstrações e workshops.',
    icon: Calendar,
    badgeClass:
      'bg-[#FDEADF] text-[#9A3412] border-[#C2410C]/25 dark:bg-[#3A2316] dark:text-[#FED7AA]',
  },
  multicanal: {
    label: 'Multicanal',
    description: 'Combinação de Meta Ads, Google Ads, WhatsApp, Email e Voz.',
    icon: Layers,
    badgeClass:
      'bg-[#f4f49e] text-[#6a381f] border-[#6a381f]/25 dark:bg-[#2f1b0f] dark:text-[#ffffb3]',
  },
};

const CHANNEL_ORDER: CampaignChannel[] = [
  'meta_ads',
  'google_ads',
  'tiktok_ads',
  'linkedin_ads',
  'whatsapp',
  'email',
  'telefone_sms',
  'presencial',
  'multicanal',
];

const CAMPAIGN_TOOLS: ToolId[] = [
  'meta_ads',
  'google_ads',
  'tiktok_ads',
  'linkedin_ads',
  'whatsapp',
  'gmail',
  'twilio_voice',
];

const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Rascunho',
  scheduled: 'Agendada',
  active: 'Ativa',
  paused: 'Pausada',
  completed: 'Concluída',
};

const STATUS_CLASSES: Record<CampaignStatus, string> = {
  draft: 'bg-[#f4f49e] text-[#6a381f] dark:bg-[#2f1b0f] dark:text-[#ffffb3]',
  scheduled: 'bg-[#E0F2FE] text-[#075985] dark:bg-[#0C2A3E] dark:text-[#7DD3FC]',
  active: 'bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]',
  paused: 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#3A280A] dark:text-[#FCD34D]',
  completed: 'bg-[#6a381f]/15 text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]',
};

function getStorageKey(scope: string): string {
  return `abizmar_campaigns_v1_${scope}`;
}

function loadCampaigns(scope: string): CampaignRecord[] {
  try {
    const raw = localStorage.getItem(getStorageKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CampaignRecord[]) : [];
  } catch {
    return [];
  }
}

function saveCampaigns(scope: string, list: CampaignRecord[]): void {
  try {
    localStorage.setItem(getStorageKey(scope), JSON.stringify(list));
  } catch {
    // Ignore storage quota errors
  }
}

export function CampanhasView({
  leads,
  settings,
  storageScope,
  organizationId,
  userId,
  onOpenConnectTool,
}: CampanhasViewProps) {
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>(() =>
    loadCampaigns(storageScope),
  );
  const [toolConnections, setToolConnections] = useState<ToolConnectionsMap>(() =>
    loadToolConnections(storageScope),
  );
  const [serverStatus, setServerStatus] =
    useState<CommunicationIntegrationStatus | null>(null);
  const [inlineToolModalId, setInlineToolModalId] = useState<ToolId | null>(null);
  const [channelFilter, setChannelFilter] = useState<'all' | CampaignChannel>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);
  const nextMonthStr = new Date(Date.now() + 30 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);

  // Form state
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<CampaignChannel>('whatsapp');
  const [status, setStatus] = useState<CampaignStatus>('draft');
  const [objective, setObjective] = useState('');
  const [messageTemplate, setMessageTemplate] = useState('');
  const [audienceMode, setAudienceMode] = useState<CampaignAudienceMode>('all');
  const [audienceStage, setAudienceStage] = useState<Stage>('Novo lead');
  const [audienceProduct, setAudienceProduct] = useState(settings.products[0] || '');
  const [budget, setBudget] = useState('0');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(nextMonthStr);

  const refreshServerStatus = useCallback(async () => {
    if (!organizationId || !userId) return;
    try {
      const snap = await fetchCommunicationState({ organizationId, userId });
      setServerStatus(snap.integrationStatus || null);
    } catch {
      setServerStatus(null);
    }
  }, [organizationId, userId]);

  useEffect(() => {
    setCampaigns(loadCampaigns(storageScope));
    setToolConnections(loadToolConnections(storageScope));
  }, [storageScope]);

  useEffect(() => {
    void refreshServerStatus();
  }, [refreshServerStatus]);

  useEffect(() => {
    const syncTools = () => {
      setToolConnections(loadToolConnections(storageScope));
    };
    window.addEventListener('abizmar:tools-updated', syncTools);
    window.addEventListener('storage', syncTools);
    return () => {
      window.removeEventListener('abizmar:tools-updated', syncTools);
      window.removeEventListener('storage', syncTools);
    };
  }, [storageScope]);

  const handleSaveTool = (conn: SavedToolConnection) => {
    const next = saveToolConnection(storageScope, conn);
    setToolConnections(next);
  };

  const handleDisconnectTool = (toolId: ToolId) => {
    const next = removeToolConnection(storageScope, toolId);
    setToolConnections(next);
  };

  const getChannelToolState = (ch: CampaignChannel) => {
    const toolId = CHANNEL_META[ch].toolId;
    if (!toolId) return null;
    return {
      toolId,
      def: getToolDefinition(toolId),
      ...resolveToolDisplayState(toolId, toolConnections, serverStatus),
    };
  };

  const connectedToolsCount = useMemo(
    () =>
      CAMPAIGN_TOOLS.filter((toolId) => {
        const st = resolveToolDisplayState(toolId, toolConnections, serverStatus);
        return st.status !== 'disconnected';
      }).length,
    [toolConnections, serverStatus],
  );

  const persist = (next: CampaignRecord[]) => {
    setCampaigns(next);
    saveCampaigns(storageScope, next);
  };

  const countMatchingLeads = (
    mode: CampaignAudienceMode,
    stageVal?: Stage,
    prodVal?: string,
  ): number => {
    if (mode === 'all') return leads.length;
    if (mode === 'stage') {
      return leads.filter((l) => l.stage === stageVal).length;
    }
    if (mode === 'product') {
      return leads.filter(
        (l) => l.product && prodVal && l.product.toLowerCase() === prodVal.toLowerCase(),
      ).length;
    }
    return leads.length;
  };

  const liveAudienceCount = useMemo(
    () => countMatchingLeads(audienceMode, audienceStage, audienceProduct),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leads, audienceMode, audienceStage, audienceProduct],
  );

  const filteredCampaigns = useMemo(() => {
    if (channelFilter === 'all') return campaigns;
    return campaigns.filter((c) => c.channel === channelFilter);
  }, [campaigns, channelFilter]);

  const kpis = useMemo(() => {
    const active = campaigns.filter((c) => c.status === 'active').length;
    const drafts = campaigns.filter((c) => c.status === 'draft').length;
    const totalBudget = campaigns.reduce((sum, c) => sum + (Number(c.budget) || 0), 0);
    const totalReach = campaigns.reduce((sum, c) => sum + (Number(c.estimatedReach) || 0), 0);
    return { total: campaigns.length, active, drafts, totalBudget, totalReach };
  }, [campaigns]);

  const openCreateModal = (presetChannel: CampaignChannel = 'whatsapp') => {
    setEditingId(null);
    setName('');
    setChannel(presetChannel);
    setStatus('draft');
    setObjective('');
    setMessageTemplate(
      presetChannel === 'whatsapp' ? settings.whatsappTemplate || '' : '',
    );
    setAudienceMode('all');
    setAudienceStage('Novo lead');
    setAudienceProduct(settings.products[0] || '');
    setBudget('0');
    setStartDate(todayStr);
    setEndDate(nextMonthStr);
    setModalOpen(true);
  };

  const openEditModal = (record: CampaignRecord) => {
    setEditingId(record.id);
    setName(record.name);
    setChannel(record.channel);
    setStatus(record.status);
    setObjective(record.objective);
    setMessageTemplate(record.messageTemplate);
    setAudienceMode(record.audienceMode);
    setAudienceStage(record.audienceStage || 'Novo lead');
    setAudienceProduct(record.audienceProduct || settings.products[0] || '');
    setBudget(String(record.budget ?? 0));
    setStartDate(record.startDate);
    setEndDate(record.endDate);
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;

    const now = Date.now();
    const linkedToolState = getChannelToolState(channel);
    const payload: CampaignRecord = {
      id: editingId || `camp-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      channel,
      status,
      objective: objective.trim(),
      messageTemplate: messageTemplate.trim(),
      audienceMode,
      audienceStage: audienceMode === 'stage' ? audienceStage : undefined,
      audienceProduct: audienceMode === 'product' ? audienceProduct : undefined,
      estimatedReach: liveAudienceCount,
      budget: Math.max(0, Number(budget) || 0),
      startDate: startDate || todayStr,
      endDate: endDate || nextMonthStr,
      linkedToolId: linkedToolState?.toolId,
      connectedAccountLabel: linkedToolState?.accountSummary,
      createdAt:
        editingId
          ? campaigns.find((c) => c.id === editingId)?.createdAt || now
          : now,
      updatedAt: now,
    };

    const next = editingId
      ? campaigns.map((c) => (c.id === editingId ? payload : c))
      : [payload, ...campaigns];
    persist(next);
    setModalOpen(false);
  };

  const toggleActive = (record: CampaignRecord) => {
    const nextStatus: CampaignStatus =
      record.status === 'active' ? 'paused' : 'active';
    persist(
      campaigns.map((c) =>
        c.id === record.id
          ? { ...c, status: nextStatus, updatedAt: Date.now() }
          : c,
      ),
    );
  };

  const duplicateCampaign = (record: CampaignRecord) => {
    const now = Date.now();
    const copy: CampaignRecord = {
      ...record,
      id: `camp-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${record.name} (Cópia)`,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    };
    persist([copy, ...campaigns]);
  };

  const deleteCampaign = (id: string) => {
    persist(campaigns.filter((c) => c.id !== id));
  };

  return (
    <main className="mx-auto max-w-[1440px] space-y-5 px-4 pt-5 pb-24 sm:px-6 md:pb-12">
      {/* Header */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div>
          <h1 className="font-display flex items-center gap-2.5 text-xl font-extrabold sm:text-2xl">
            <Megaphone className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>Campanhas Comerciais</span>
          </h1>
          <p className="mt-1 text-xs text-[#6a381f]/75 sm:text-sm dark:text-[#ffffb3]/75">
            Crie e acompanhe campanhas ligadas diretamente às suas contas de Meta Ads, Google Ads, TikTok Ads, LinkedIn Ads, WhatsApp, Email e Voz.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (onOpenConnectTool) {
                onOpenConnectTool('meta_ads');
              } else {
                setInlineToolModalId('meta_ads');
              }
            }}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl border border-[#6a381f]/25 bg-[#f4f49e]/70 px-4 py-2 text-xs font-bold text-[#6a381f] transition-colors hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
          >
            <Plug className="h-4 w-4" aria-hidden="true" />
            <span>
              Conectar ferramentas ({connectedToolsCount}/{CAMPAIGN_TOOLS.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              openCreateModal(channelFilter === 'all' ? 'meta_ads' : channelFilter)
            }
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-xl bg-[#6a381f] px-4 py-2 text-sm font-bold text-[#ffffb3] shadow-sm transition-colors hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Criar campanha</span>
          </button>
        </div>
      </section>

      {/* Connected Campaign Tools Strip */}
      <section className="rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-extrabold">
              Ferramentas de campanha vinculadas
            </h2>
            <p className="text-[11px] opacity-75">
              Clique em qualquer canal para informar o número, email ou ID da conta de anúncios e ativá-lo nas campanhas.
            </p>
          </div>
          <span className="font-mono-num text-[11px] font-bold opacity-80">
            {connectedToolsCount} de {CAMPAIGN_TOOLS.length} vinculada(s)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
          {CAMPAIGN_TOOLS.map((toolId) => {
            const def = getToolDefinition(toolId);
            const state = resolveToolDisplayState(toolId, toolConnections, serverStatus);
            const isLinked = state.status !== 'disconnected';
            return (
              <button
                key={toolId}
                type="button"
                onClick={() => setInlineToolModalId(toolId)}
                className={`flex cursor-pointer flex-col items-start justify-between gap-1.5 rounded-xl border p-2.5 text-left transition-colors ${
                  state.status === 'connected'
                    ? 'border-[#15803D]/35 bg-[#E2F4EC]/60 hover:bg-[#E2F4EC] dark:border-[#4CC38A]/30 dark:bg-[#14352A]/60'
                    : isLinked
                      ? 'border-[#D97706]/35 bg-[#FEF3C7]/60 hover:bg-[#FEF3C7] dark:border-[#FCD34D]/25 dark:bg-[#3A280A]/50'
                      : 'border-[#6a381f]/20 bg-[#f4f49e]/45 hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:hover:bg-[#2f1b0f]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1">
                  <span className="truncate text-xs font-extrabold">{def.shortName}</span>
                  {isLinked ? (
                    <CheckCircle2
                      className={`h-3.5 w-3.5 shrink-0 ${
                        state.status === 'connected'
                          ? 'text-[#15803D] dark:text-[#4CC38A]'
                          : 'text-[#B45309] dark:text-[#FCD34D]'
                      }`}
                    />
                  ) : (
                    <Plug className="h-3.5 w-3.5 shrink-0 opacity-55" />
                  )}
                </div>
                <span className="w-full truncate text-[10px] font-medium opacity-75">
                  {state.accountSummary || 'Clique para conectar'}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* KPI Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <p className="text-[11px] font-semibold uppercase opacity-70">Total de campanhas</p>
          <p className="mt-1 font-mono-num text-2xl font-extrabold">{kpis.total}</p>
        </div>
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <p className="text-[11px] font-semibold uppercase opacity-70">Ativas agora</p>
          <p className="mt-1 font-mono-num text-2xl font-extrabold text-[#15803D] dark:text-[#4CC38A]">
            {kpis.active}
          </p>
        </div>
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <p className="text-[11px] font-semibold uppercase opacity-70">Alcance estimado</p>
          <p className="mt-1 font-mono-num text-2xl font-extrabold">{kpis.totalReach}</p>
          <p className="mt-0.5 text-[11px] opacity-70">{leads.length} leads no CRM</p>
        </div>
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <p className="text-[11px] font-semibold uppercase opacity-70">Orçamento planeado</p>
          <p className="mt-1 font-mono-num text-xl font-extrabold sm:text-2xl">
            {formatCurrency(kpis.totalBudget, settings.currencySymbol)}
          </p>
        </div>
      </section>

      {/* Channel Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setChannelFilter('all')}
          className={`min-h-[36px] cursor-pointer rounded-lg border px-3 text-xs font-semibold transition-colors ${
            channelFilter === 'all'
              ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
              : 'border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f]/85 hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/85'
          }`}
        >
          Todos os canais ({campaigns.length})
        </button>
        {CHANNEL_ORDER.map((ch) => {
          const meta = CHANNEL_META[ch];
          const Icon = meta.icon;
          const count = campaigns.filter((c) => c.channel === ch).length;
          const active = channelFilter === ch;
          return (
            <button
              key={ch}
              type="button"
              onClick={() => setChannelFilter(ch)}
              className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f]/85 hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/85'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{meta.label}</span>
              <span className="font-mono-num opacity-75">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Campaigns List or Empty State */}
      {filteredCampaigns.length === 0 ? (
        <section className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/70 px-6 py-12 text-center dark:border-[#ffffb3]/25 dark:bg-[#24140b]/70">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#6a381f]/10 dark:bg-[#ffffb3]/10">
            <Megaphone className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display mt-3 text-base font-extrabold">
            {channelFilter === 'all'
              ? 'Ainda não tem campanhas criadas'
              : `Nenhuma campanha no canal ${CHANNEL_META[channelFilter].label}`}
          </h2>
          <p className="mt-1 max-w-md text-xs opacity-75">
            Crie a sua primeira campanha escolhendo o canal ideal (Meta Ads, Google Ads, TikTok Ads, LinkedIn Ads, WhatsApp, Email, Telefone / VoIP, Presencial ou Multicanal) e o público-alvo do CRM.
          </p>
          <button
            type="button"
            onClick={() => openCreateModal(channelFilter === 'all' ? 'meta_ads' : channelFilter)}
            className="mt-4 inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Criar primeira campanha</span>
          </button>
        </section>
      ) : (
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredCampaigns.map((camp) => {
            const meta = CHANNEL_META[camp.channel];
            const Icon = meta.icon;
            return (
              <article
                key={camp.id}
                className="flex flex-col justify-between rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 shadow-sm dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${meta.badgeClass}`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {meta.label}
                    </span>
                    <span
                      className={`rounded-lg px-2 py-0.5 text-[10px] font-bold uppercase ${STATUS_CLASSES[camp.status]}`}
                    >
                      {STATUS_LABELS[camp.status]}
                    </span>
                  </div>

                  <div>
                    <h3 className="font-display text-base font-extrabold leading-snug">
                      {camp.name}
                    </h3>
                    {camp.objective && (
                      <p className="mt-1 line-clamp-2 text-xs opacity-75">
                        {camp.objective}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/50 p-2.5 text-xs dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]">
                    <div>
                      <span className="block text-[10px] uppercase opacity-65">Público</span>
                      <span className="inline-flex items-center gap-1 font-mono-num font-bold">
                        <Users className="h-3 w-3" aria-hidden="true" />
                        {camp.estimatedReach} leads
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase opacity-65">Orçamento</span>
                      <span className="font-mono-num font-bold">
                        {formatCurrency(camp.budget, settings.currencySymbol)}
                      </span>
                    </div>
                    <div className="col-span-2 text-[11px] font-mono-num opacity-75">
                      Período: {camp.startDate} → {camp.endDate}
                    </div>
                    {(() => {
                      const liveState = getChannelToolState(camp.channel);
                      const accountText =
                        camp.connectedAccountLabel || liveState?.accountSummary;
                      if (!accountText) return null;
                      return (
                        <div className="col-span-2 truncate border-t border-[#6a381f]/10 pt-1.5 text-[11px] font-semibold opacity-85 dark:border-[#ffffb3]/10">
                          Conta: {accountText}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
                  <button
                    type="button"
                    onClick={() => toggleActive(camp)}
                    className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/70 px-3 text-xs font-semibold hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:hover:bg-[#2f1b0f]"
                  >
                    {camp.status === 'active' ? (
                      <>
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ativar</span>
                      </>
                    )}
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(camp)}
                      title="Editar campanha"
                      aria-label="Editar campanha"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateCampaign(camp)}
                      title="Duplicar campanha"
                      aria-label="Duplicar campanha"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCampaign(camp.id)}
                      title="Eliminar campanha"
                      aria-label="Eliminar campanha"
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#9A3412] hover:bg-[#FDEADF] dark:text-[#FB923C] dark:hover:bg-[#3A2316]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Create / Edit Campaign Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="campanha-modal-title"
            onSubmit={handleSubmit}
            className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
          >
            <div className="flex items-center justify-between border-b border-[#6a381f]/20 px-5 py-4 dark:border-[#ffffb3]/20">
              <h2 id="campanha-modal-title" className="font-display text-lg font-extrabold">
                {editingId ? 'Editar campanha' : 'Criar nova campanha'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Fechar modal"
                className="cursor-pointer rounded-lg p-1.5 hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Name & Status */}
              <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Nome da campanha *</span>
                  <input
                    required
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ex: Reativação de clientes Q1"
                    className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-sm dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Estado</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CampaignStatus)}
                    className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-sm dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  >
                    {Object.entries(STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Channel Selector Cards */}
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold">
                  Escolha o canal da campanha *
                </span>
                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {CHANNEL_ORDER.map((ch) => {
                    const meta = CHANNEL_META[ch];
                    const Icon = meta.icon;
                    const selected = channel === ch;
                    const toolState = getChannelToolState(ch);
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setChannel(ch)}
                        className={`flex cursor-pointer flex-col items-start gap-1 rounded-xl border p-3 text-left transition-all ${
                          selected
                            ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] shadow-sm dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                            : 'border-[#6a381f]/20 bg-[#f4f49e]/40 hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:hover:bg-[#2f1b0f]'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between gap-2 text-xs font-bold">
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{meta.label}</span>
                          </span>
                          {toolState && (
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                toolState.status === 'connected'
                                  ? 'bg-[#15803D] dark:bg-[#4CC38A]'
                                  : toolState.status === 'pending_server'
                                    ? 'bg-[#D97706] dark:bg-[#FCD34D]'
                                    : 'bg-[#6a381f]/30 dark:bg-[#ffffb3]/30'
                              }`}
                              title={toolState.label}
                            />
                          )}
                        </div>
                        <p className="text-[10px] leading-snug opacity-80">
                          {meta.description}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Live Tool Connection Banner for Selected Channel */}
                {(() => {
                  const selectedTool = getChannelToolState(channel);
                  if (!selectedTool) return null;
                  const isLinked = selectedTool.status !== 'disconnected';
                  return (
                    <div
                      className={`mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                        selectedTool.status === 'connected'
                          ? 'border-[#15803D]/30 bg-[#E2F4EC]/75 text-[#166534] dark:border-[#4CC38A]/30 dark:bg-[#14352A] dark:text-[#4CC38A]'
                          : isLinked
                            ? 'border-[#D97706]/30 bg-[#FEF3C7]/80 text-[#78350F] dark:border-[#FCD34D]/25 dark:bg-[#3A280A] dark:text-[#FCD34D]'
                            : 'border-[#6a381f]/25 bg-[#f4f49e]/65 text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">
                          {isLinked
                            ? `${selectedTool.def.shortName}: ${selectedTool.label}`
                            : `${selectedTool.def.shortName} ainda não está conectado`}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] opacity-85">
                          {selectedTool.accountSummary
                            ? `Conta vinculada: ${selectedTool.accountSummary}`
                            : `Vincule a sua conta de ${selectedTool.def.shortName} para associar automaticamente esta campanha.`}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInlineToolModalId(selectedTool.toolId)}
                        className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3 text-[11px] font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
                      >
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {isLinked
                            ? 'Gerir ligação'
                            : `Conectar ${selectedTool.def.shortName}`}
                        </span>
                      </button>
                    </div>
                  );
                })()}
              </div>

              {/* Audience Segmentation */}
              <div className="grid gap-3 rounded-xl border border-[#6a381f]/15 bg-[#f4f49e]/40 p-3 sm:grid-cols-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/70">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Público-alvo</span>
                  <select
                    value={audienceMode}
                    onChange={(e) =>
                      setAudienceMode(e.target.value as CampaignAudienceMode)
                    }
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                  >
                    <option value="all">Todos os leads do CRM</option>
                    <option value="stage">Por etapa do funil</option>
                    <option value="product">Por produto / serviço</option>
                  </select>
                </label>

                {audienceMode === 'stage' && (
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold">Etapa do funil</span>
                    <select
                      value={audienceStage}
                      onChange={(e) => setAudienceStage(e.target.value as Stage)}
                      className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                    >
                      {STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {audienceMode === 'product' && (
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold">Produto / Serviço</span>
                    <select
                      value={audienceProduct}
                      onChange={(e) => setAudienceProduct(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                    >
                      <option value="">Selecionar...</option>
                      {settings.products.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <p className="text-xs font-semibold opacity-80 sm:col-span-2">
                  Alcance estimado no CRM:{' '}
                  <span className="font-mono-num font-extrabold">
                    {liveAudienceCount} lead{liveAudienceCount === 1 ? '' : 's'}
                  </span>
                </p>
              </div>

              {/* Dates & Budget */}
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Data início</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">Data fim</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold">
                    Orçamento ({settings.currencySymbol})
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 font-mono-num text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                  />
                </label>
              </div>

              {/* Objective & Message */}
              <label className="block space-y-1">
                <span className="text-xs font-semibold">Objetivo / Descrição</span>
                <input
                  type="text"
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  placeholder="Ex: Aumentar agendamentos de demonstração em 25%"
                  className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 px-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold">
                  Mensagem base / Guião da campanha
                </span>
                <textarea
                  rows={3}
                  value={messageTemplate}
                  onChange={(e) => setMessageTemplate(e.target.value)}
                  placeholder="Escreva a mensagem ou guião que a equipa irá utilizar neste canal..."
                  className="w-full resize-none rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/40 p-3 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#6a381f]/20 px-5 py-3.5 dark:border-[#ffffb3]/20">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:hover:bg-[#2f1b0f]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[40px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
              >
                {editingId ? 'Guardar alterações' : 'Criar campanha'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Inline Tool Connection Modal (preserves campaign draft!) */}
      <ToolConnectModal
        open={inlineToolModalId !== null}
        toolId={inlineToolModalId}
        connections={toolConnections}
        serverStatus={serverStatus}
        onClose={() => setInlineToolModalId(null)}
        onSave={handleSaveTool}
        onDisconnect={handleDisconnectTool}
      />
    </main>
  );
}
