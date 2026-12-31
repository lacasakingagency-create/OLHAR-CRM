import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Calendar,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Globe,
  LogOut,
  Mail,
  Megaphone,
  MessageCircle,
  PhoneCall,
  Plug,
  Plus,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { AuthUser, CrmSettings, ViewMode } from '../types/crm';
import type { EffectivePermissions } from '../types/rbac';
import { hasPermission } from '../features/rbac/rbacEngine';
import {
  CURRENCY_OPTIONS,
  type DetectedLocaleCurrency,
  ExchangeRatesSnapshot,
  getConversionRate,
} from '../utils/currencyConverter';
import { fetchCommunicationState } from '../features/communication/services/communicationClient';
import type { CommunicationIntegrationStatus } from '../features/communication/types/communication';
import {
  loadToolConnections,
  removeToolConnection,
  resolveToolDisplayState,
  saveToolConnection,
  TOOL_CATALOG,
  type ToolConnectionsMap,
  type ToolId,
} from '../features/integrations/toolConnections';
import { ToolConnectModal } from './ToolConnectModal';
import { SubscriptionBillingTab } from './SubscriptionBillingTab';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: 'general' | 'integrations' | 'billing';
  initialToolId?: ToolId | null;
  organizationId?: string;
  authUser: AuthUser | null;
  settings: CrmSettings;
  exchangeRates: ExchangeRatesSnapshot;
  refreshingRates: boolean;
  onRefreshRates: () => void;
  onClose: () => void;
  onNavigateView?: (view: ViewMode) => void;
  onUpdateSettings: (
    next: CrmSettings,
    feedbackMessage?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onChangeCurrencyRealtime: (
    nextCurrency: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onLogout: () => void;
  isSuperAdmin?: boolean;
  detectedLocale?: DetectedLocaleCurrency | null;
  effectivePermissions?: EffectivePermissions | null;
}

export function SettingsModal({
  isOpen,
  initialTab = 'general',
  initialToolId = null,
  organizationId,
  authUser,
  settings,
  exchangeRates,
  refreshingRates,
  onRefreshRates,
  onClose,
  onNavigateView,
  onUpdateSettings,
  onChangeCurrencyRealtime,
  onLogout,
  isSuperAdmin = false,
  detectedLocale = null,
  effectivePermissions = null,
}: SettingsModalProps) {
  const canViewBilling =
    !isSuperAdmin &&
    (!effectivePermissions || hasPermission(effectivePermissions, 'billing', 'view'));
  const storageScope = organizationId || authUser?.id || 'default';
  const [activeTab, setActiveTab] = useState<'general' | 'integrations' | 'billing'>(
    !canViewBilling && initialTab === 'billing' ? 'general' : initialTab,
  );
  const [integrationStatus, setIntegrationStatus] =
    useState<CommunicationIntegrationStatus | null>(null);
  const [toolConnections, setToolConnections] = useState<ToolConnectionsMap>({});
  const [activeToolModalId, setActiveToolModalId] = useState<ToolId | null>(null);
  const [checkingIntegrations, setCheckingIntegrations] = useState(false);
  const [sellerName, setSellerName] = useState(settings.sellerName);
  const [whatsappTemplate, setWhatsappTemplate] = useState(
    settings.whatsappTemplate,
  );
  const [currencySymbol, setCurrencySymbol] = useState(settings.currencySymbol);
  const [products, setProducts] = useState<string[]>(settings.products);
  const [newProduct, setNewProduct] = useState('');
  const [productStatus, setProductStatus] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const refreshIntegrationStatus = useCallback(async () => {
    if (!organizationId || !authUser?.id) return;
    setCheckingIntegrations(true);
    try {
      const snap = await fetchCommunicationState({
        organizationId,
        userId: authUser.id,
      });
      setIntegrationStatus(snap.integrationStatus || null);
    } catch {
      setIntegrationStatus(null);
    } finally {
      setCheckingIntegrations(false);
    }
  }, [organizationId, authUser?.id]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(!canViewBilling && initialTab === 'billing' ? 'general' : initialTab);
    setActiveToolModalId(initialToolId || null);
    setToolConnections(loadToolConnections(storageScope));
    setSellerName(settings.sellerName);
    setWhatsappTemplate(settings.whatsappTemplate);
    setCurrencySymbol(settings.currencySymbol);
    setProducts(settings.products);
    setNewProduct('');
    setProductStatus(null);
    setSaving(false);
    if (initialTab === 'integrations' || initialToolId) {
      void refreshIntegrationStatus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialTab, initialToolId, storageScope, canViewBilling]);

  useEffect(() => {
    if (!isOpen) return;
    setCurrencySymbol(settings.currencySymbol);
    setProducts(settings.products);
  }, [isOpen, settings.currencySymbol, settings.products]);

  if (!isOpen) return null;

  const buildCurrentSettings = (
    overrideProducts?: string[],
    overrideCurrency?: string,
  ): CrmSettings => ({
    ...settings,
    sellerName: sellerName.trim(),
    whatsappTemplate:
      whatsappTemplate.trim() ||
      'Olá! Fala {vendedor}. Posso apresentar-lhe a nossa solução?',
    currencySymbol: (overrideCurrency ?? currencySymbol).trim() || 'Kz',
    products: overrideProducts ?? products,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setProductStatus(null);
    try {
      const res = await onUpdateSettings(
        buildCurrentSettings(),
        'Definições guardadas no Supabase.',
      );
      if (res.ok) {
        onClose();
      } else {
        setProductStatus({
          type: 'err',
          text: res.error || 'Erro ao guardar definições no Supabase.',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddProduct = async () => {
    if (saving) return;
    const trimmed = newProduct.trim();
    if (!trimmed) return;
    if (products.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
      setProductStatus({ type: 'err', text: `"${trimmed}" já existe na lista.` });
      return;
    }
    const nextProducts = [...products, trimmed];
    setSaving(true);
    setProductStatus(null);
    try {
      const res = await onUpdateSettings(
        buildCurrentSettings(nextProducts),
        `Produto "${trimmed}" adicionado e guardado no Supabase.`,
      );
      if (res.ok) {
        setProducts(nextProducts);
        setNewProduct('');
        setProductStatus({
          type: 'ok',
          text: `Produto "${trimmed}" adicionado e guardado.`,
        });
      } else {
        setProductStatus({
          type: 'err',
          text: res.error || 'Falha ao guardar produto no Supabase.',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (prod: string) => {
    if (saving) return;
    const nextProducts = products.filter((p) => p !== prod);
    setSaving(true);
    setProductStatus(null);
    try {
      const res = await onUpdateSettings(
        buildCurrentSettings(nextProducts),
        `Produto "${prod}" eliminado do Supabase.`,
      );
      if (res.ok) {
        setProducts(nextProducts);
        setProductStatus({
          type: 'ok',
          text: `Produto "${prod}" eliminado e guardado.`,
        });
      } else {
        setProductStatus({
          type: 'err',
          text: res.error || 'Falha ao eliminar produto no Supabase.',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCurrencySelect = async (nextCurrency: string) => {
    if (saving) return;
    const prev = currencySymbol;
    setSaving(true);
    setProductStatus(null);
    try {
      const res = await onChangeCurrencyRealtime(nextCurrency);
      if (res.ok) {
        setCurrencySymbol(nextCurrency);
      } else {
        setCurrencySymbol(prev);
        setProductStatus({
          type: 'err',
          text: res.error || 'Erro ao alterar moeda no Supabase.',
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const rateFromUsd = getConversionRate('USD', currencySymbol, exchangeRates);
  const rateFromEur = getConversionRate('€', currencySymbol, exchangeRates);
  const rateUpdatedTime = new Date(exchangeRates.updatedAt).toLocaleTimeString(
    'pt-PT',
    { hour: '2-digit', minute: '2-digit' },
  );

  const getToolIcon = (id: ToolId) => {
    switch (id) {
      case 'whatsapp':
        return MessageCircle;
      case 'gmail':
        return Mail;
      case 'meta_ads':
        return Megaphone;
      case 'google_ads':
        return Globe;
      case 'tiktok_ads':
        return Video;
      case 'linkedin_ads':
        return Share2;
      case 'calendar':
        return Calendar;
      case 'twilio_voice':
        return PhoneCall;
      case 'gemini':
        return Sparkles;
      default:
        return Bot;
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Definições e gestão de dados"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1a0e08]/65 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[#6a381f]/25 bg-[#ffffb3] shadow-2xl transition-all md:rounded-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b] ${
          activeTab === 'integrations' || activeTab === 'billing' ? 'max-w-[780px]' : 'max-w-[580px]'
        }`}
      >
        <div className="flex items-center justify-between border-b border-[#6a381f]/20 px-5 py-4 dark:border-[#ffffb3]/20">
          <h2 className="font-display text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Definições do Perfil &amp; CRM
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar definições"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs inside Settings: Geral | Conectar ferramentas */}
        <div
          role="tablist"
          aria-label="Secções das definições"
          className="flex items-center gap-2 border-b border-[#6a381f]/15 bg-[#f9f8a4]/70 px-5 py-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/70"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            onClick={() => setActiveTab('general')}
            className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
              activeTab === 'general'
                ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                : 'text-[#6a381f]/80 hover:bg-[#f4f49e] dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f]'
            }`}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Definições gerais</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'integrations'}
            onClick={() => {
              setActiveTab('integrations');
              void refreshIntegrationStatus();
            }}
            className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
              activeTab === 'integrations'
                ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                : 'text-[#6a381f]/80 hover:bg-[#f4f49e] dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f]'
            }`}
          >
            <Plug className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Conectar ferramentas</span>
          </button>

          {canViewBilling && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'billing'}
              onClick={() => setActiveTab('billing')}
              className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-3.5 text-xs font-bold transition-colors ${
                activeTab === 'billing'
                  ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                  : 'text-[#6a381f]/80 hover:bg-[#f4f49e] dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f]'
              }`}
            >
              <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Subscrição e faturação</span>
            </button>
          )}
        </div>

        {canViewBilling && activeTab === 'billing' ? (
          <SubscriptionBillingTab
            organizationId={organizationId}
            userId={authUser?.id}
            onClose={onClose}
            exchangeRates={exchangeRates}
            detectedLocale={detectedLocale}
          />
        ) : activeTab === 'integrations' ? (
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/65 px-3.5 py-2.5 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Credenciais e tokens são geridos exclusivamente no servidor seguro (sem exposição de chaves no navegador).
                </span>
              </div>
              <button
                type="button"
                disabled={checkingIntegrations}
                onClick={() => {
                  void refreshIntegrationStatus();
                }}
                className="inline-flex min-h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 text-[11px] font-bold hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:hover:bg-[#2f1b0f]"
              >
                <RefreshCw
                  className={`h-3 w-3 ${checkingIntegrations ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Verificar estado</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {TOOL_CATALOG.map((tool) => {
                const Icon = getToolIcon(tool.id);
                const state = resolveToolDisplayState(
                  tool.id,
                  toolConnections,
                  integrationStatus,
                );
                const isReady = state.status !== 'disconnected';
                const shortcutView: ViewMode | undefined =
                  tool.campaignChannelId
                    ? 'campanhas'
                    : tool.id === 'calendar'
                      ? 'agenda'
                      : tool.id === 'gemini' || tool.id === 'claude' || tool.id === 'openai'
                        ? 'brain'
                        : undefined;
                const shortcutLabel = tool.campaignChannelId
                  ? 'Usar em Campanhas'
                  : tool.id === 'calendar'
                    ? 'Abrir Agenda'
                    : 'Abrir BRAIN';

                return (
                  <article
                    key={tool.id}
                    className="flex flex-col justify-between rounded-xl border border-[#6a381f]/20 bg-[#f9f8a4]/65 p-4 transition-colors hover:border-[#6a381f]/45 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#6a381f]/12 text-[#6a381f] dark:bg-[#ffffb3]/12 dark:text-[#ffffb3]">
                            <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                          </span>
                          <div>
                            <h3 className="text-sm font-extrabold leading-tight text-[#6a381f] dark:text-[#ffffb3]">
                              {tool.name}
                            </h3>
                            <p className="text-[11px] font-medium text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                              {tool.category}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`inline-flex shrink-0 items-center gap-1 text-[10px] font-bold ${
                            state.status === 'connected'
                              ? 'text-[#166534] dark:text-[#4CC38A]'
                              : state.status === 'pending_server'
                                ? 'text-[#92400E] dark:text-[#FCD34D]'
                                : 'text-[#9A3412] dark:text-[#FED7AA]'
                          }`}
                        >
                          {isReady && (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          )}
                          {state.label}
                        </span>
                      </div>

                      <p className="mt-2.5 text-xs leading-relaxed text-[#6a381f]/85 dark:text-[#ffffb3]/85">
                        {tool.description}
                      </p>

                      {state.accountSummary && (
                        <p className="mt-1.5 font-mono-num text-[11px] font-semibold text-[#15803D] dark:text-[#4CC38A]">
                          Conta: {state.accountSummary}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/12 pt-2.5 dark:border-[#ffffb3]/12">
                      <button
                        type="button"
                        onClick={() => setActiveToolModalId(tool.id)}
                        className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold transition-colors ${
                          isReady
                            ? 'border border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] hover:bg-[#eae88e] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]'
                            : 'bg-[#6a381f] text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                        }`}
                      >
                        <Plug className="h-3 w-3" aria-hidden="true" />
                        <span>{isReady ? 'Gerir ligação' : 'Conectar'}</span>
                      </button>

                      {shortcutView && onNavigateView && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onNavigateView(shortcutView);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold text-[#6a381f] underline-offset-2 hover:underline dark:text-[#ffffb3]"
                        >
                          <span>{shortcutLabel}</span>
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="flex items-center justify-end border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                Fechar
              </button>
            </div>
          </div>
        ) : (
        <form
          onSubmit={handleSave}
          className="flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="set-seller"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                O seu nome (para mensagens WhatsApp)
              </label>
              <input
                id="set-seller"
                type="text"
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="set-currency"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Moeda dos negócios
              </label>
              <select
                id="set-currency"
                value={currencySymbol}
                onChange={(e) => handleCurrencySelect(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                {CURRENCY_OPTIONS.map((opt) => (
                  <option key={opt.symbol} value={opt.symbol}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                <span className="font-mono-num">
                  1 USD ={' '}
                  {new Intl.NumberFormat('pt-PT', {
                    maximumFractionDigits: 2,
                  }).format(rateFromUsd)}{' '}
                  {currencySymbol} · 1 € ={' '}
                  {new Intl.NumberFormat('pt-PT', {
                    maximumFractionDigits: 2,
                  }).format(rateFromEur)}{' '}
                  {currencySymbol} ({rateUpdatedTime})
                </span>
                <button
                  type="button"
                  onClick={onRefreshRates}
                  disabled={refreshingRates}
                  title="Atualizar taxa de câmbio em tempo real"
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-[#6a381f] hover:bg-[#f4f49e] disabled:opacity-50 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${refreshingRates ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Atualizar</span>
                </button>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="set-wa-template"
              className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
            >
              Modelo de mensagem WhatsApp
            </label>
            <textarea
              id="set-wa-template"
              rows={2}
              value={whatsappTemplate}
              onChange={(e) => setWhatsappTemplate(e.target.value)}
              className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
            />
            <p className="mt-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Variáveis disponíveis: {'{vendedor}'}, {'{produto}'}, {'{empresa}'},{' '}
              {'{contacto}'}
            </p>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
              Produtos / Soluções disponíveis
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={newProduct}
                onChange={(e) => setNewProduct(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddProduct();
                  }
                }}
                placeholder="Adicionar produto..."
                className="min-h-[40px] flex-1 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-1.5 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
              <button
                type="button"
                onClick={() => {
                  void handleAddProduct();
                }}
                disabled={!newProduct.trim() || saving}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Adicionar</span>
              </button>
            </div>
            {productStatus && (
              <p
                role={productStatus.type === 'err' ? 'alert' : 'status'}
                className={`mt-1.5 text-xs font-medium ${
                  productStatus.type === 'ok'
                    ? 'text-[#15803D] dark:text-[#4CC38A]'
                    : 'text-[#C2410C] dark:text-[#FB923C]'
                }`}
              >
                {productStatus.text}
              </p>
            )}
            <ul className="mt-2 divide-y divide-[#6a381f]/15 rounded-lg border border-[#6a381f]/20 dark:divide-[#ffffb3]/15 dark:border-[#ffffb3]/20">
              {products.length === 0 ? (
                <li className="px-3 py-2.5 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                  Nenhum produto listado. Adicione um acima conforme a sua empresa.
                </li>
              ) : (
                products.map((prod) => (
                  <li
                    key={prod}
                    className="flex items-center justify-between px-3 py-2 text-sm text-[#6a381f] dark:text-[#ffffb3]"
                  >
                    <span>{prod}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        void handleDeleteProduct(prod);
                      }}
                      aria-label={`Eliminar ${prod}`}
                      title={`Eliminar ${prod}`}
                      className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[#6a381f]/75 transition-colors hover:bg-[#FDEADF] hover:text-[#C2410C] disabled:opacity-40 dark:text-[#ffffb3]/75 dark:hover:bg-[#3A2316] dark:hover:text-[#FB923C]"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3.5 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Terminar sessão{authUser ? ` (${authUser.identifier})` : ''}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-sm font-medium text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
              >
                {saving ? 'A guardar...' : 'Guardar definições'}
              </button>
            </div>
          </div>
        </form>
        )}
      </div>

      <ToolConnectModal
        open={Boolean(activeToolModalId)}
        toolId={activeToolModalId}
        connections={toolConnections}
        serverStatus={integrationStatus}
        onClose={() => setActiveToolModalId(null)}
        onSave={(conn) => {
          const next = saveToolConnection(storageScope, conn);
          setToolConnections(next);
        }}
        onDisconnect={(tid) => {
          const next = removeToolConnection(storageScope, tid);
          setToolConnections(next);
        }}
      />
    </div>
  );
}
