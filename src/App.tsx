import { useCallback, useEffect, useMemo, useState } from 'react';
import { AgendaView } from './components/AgendaView';
import { AuthScreen } from './components/AuthScreen';
import { WelcomeScreen } from './components/WelcomeScreen';
import {
  InviteAcceptScreen,
  PENDING_INVITE_STORAGE_KEY,
} from './components/InviteAcceptScreen';
import { SubscriptionOnboardingScreen } from './components/SubscriptionOnboardingScreen';
import { SubscriptionAccessBlockedScreen } from './components/SubscriptionAccessBlockedScreen';
import { DashboardView } from './components/DashboardView';
import { KanbanBoard } from './components/KanbanBoard';
import { LeadDrawer } from './components/LeadDrawer';
import { LeadsTableView } from './components/LeadsTableView';
import { NewLeadModal } from './components/NewLeadModal';
import { OlharOrgBootstrapBanner } from './components/OlharOrgBootstrapBanner';
import { SettingsModal } from './components/SettingsModal';
import { TodayAgendaView } from './components/TodayAgendaView';
import { TodaySummary } from './components/TodaySummary';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { loadStoredAvatar } from './components/ProfileAvatarModal';
import {
  TelefoniaIntegradaDrawer,
  type CallLaunchRequest,
} from './components/TelefoniaIntegradaDrawer';
import { CampanhasView } from './components/CampanhasView';
import type { ToolId } from './features/integrations/toolConnections';
import { DEFAULT_SETTINGS, STAGES } from './data/initialData';
import {
  BootstrapExecutionResult,
  findExistingOlharOrganization,
  isBootstrapOwner,
} from './features/admin/olharBootstrap';
import { AbizmarBrainWorkspace } from './components/AbizmarBrainWorkspace';
import { CrmAiMutation } from './features/ai/types/ai';
import { EnterpriseCenter } from './features/enterprise/components/EnterpriseCenter';
import { fetchEnterpriseStructure } from './features/enterprise/services/enterpriseClient';
import { GoalsAndBillingCenter } from './features/goals/components/GoalsAndBillingCenter';
import { ReportsCenter } from './features/goals/components/ReportsCenter';
import {
  fetchGoalsState,
  type GoalsStateResponse,
} from './features/goals/services/goalsClient';
import { PortalAdminCenter } from './features/portal/components/PortalAdminCenter';
import { fetchSubscriptionState } from './features/subscriptions/subscriptionClient';
import {
  acceptPendingInvitationById,
  fetchMyPendingInvitations,
  fetchMyPermissions,
  logTeamAuditEvent,
  type PendingInvitationItem,
} from './features/team/services/teamClient';
import {
  canViewNavItem,
  filterRecordsByScope,
  getAuthorizedFallbackView,
  hasPermission,
  resolveEffectivePermissions,
} from './features/rbac/rbacEngine';
import type { EffectivePermissions } from './types/rbac';
import type { SubscriptionStatePayload } from './types/subscriptions';
import type { EnterpriseStructureSnapshot } from './types/enterprise';
import {
  deleteSupabaseLead,
  ensureUserWorkspaceOrganization,
  fetchSupabaseLeadsResult,
  fetchSupabaseSettingsResult,
  insertSupabaseEvent,
  isRealOrganizationUuid,
  isSupabaseConfigured,
  sharedRealtimeManager,
  supabase,
  upsertSupabaseActivity,
  upsertSupabaseAppointment,
  upsertSupabaseClient,
  upsertSupabaseLead,
  upsertSupabaseSettings,
  useRealtimeLeads,
  useRealtimeNotifications,
} from './lib/supabase';
import {
  AuthUser,
  Channel,
  ClientContact,
  ContactResult,
  CrmFilters,
  CrmSettings,
  Lead,
  LeadEvent,
  OrganizationSummary,
  Stage,
  ViewMode,
} from './types/crm';
import {
  DAY_MS,
  exportLeadsToCsv,
  getActionTiming,
  getConsecutiveFails,
  getEndOfToday,
  getIdleDays,
  isTerminalStage,
} from './utils/crmHelpers';
import {
  convertCurrencyValue,
  detectCountryAndCurrency,
  detectLocalCurrencySync,
  type DetectedLocaleCurrency,
  ExchangeRatesSnapshot,
  fetchLiveExchangeRates,
  loadCachedExchangeRates,
} from './utils/currencyConverter';

const LEGACY_LOCAL_KEYS = [
  'prospeccao_crm_leads_v1',
  'prospeccao_crm_settings_v1',
  'olhar_crm_session_v1',
  'olhar_crm_accounts_v1',
];

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('invite');
    if (raw && raw.trim().length >= 10) return raw.trim();
    try {
      const stored = window.sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY);
      return stored && stored.trim().length >= 10 ? stored.trim() : null;
    } catch {
      return null;
    }
  });
  const [pendingInvitations, setPendingInvitations] = useState<PendingInvitationItem[]>([]);
  const [pendingInviteDismissed, setPendingInviteDismissed] = useState(false);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(null);
  const [pendingInviteError, setPendingInviteError] = useState<string | null>(null);
  const [effectivePermissions, setEffectivePermissions] =
    useState<EffectivePermissions | null>(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const [subscriptionState, setSubscriptionState] =
    useState<SubscriptionStatePayload | null>(null);
  const [subscriptionLoadedScope, setSubscriptionLoadedScope] = useState<string | null>(null);
  const [subscriptionChecking, setSubscriptionChecking] = useState(false);
  const [orgResolvedUserId, setOrgResolvedUserId] = useState<string | null>(null);
  const [superAdminCheckedUserId, setSuperAdminCheckedUserId] = useState<string | null>(null);
  const [activeOrg, setActiveOrg] = useState<OrganizationSummary | null>(null);
  const [userOrgs, setUserOrgs] = useState<OrganizationSummary[]>([]);
  const [bootstrapResult, setBootstrapResult] = useState<BootstrapExecutionResult | null>(null);
  const [bootstrapDismissed, setBootstrapDismissed] = useState(false);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [settings, setSettings] = useState<CrmSettings>(DEFAULT_SETTINGS);
  const [view, setView] = useState<ViewMode>('funil');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [newLeadOpen, setNewLeadOpen] = useState(false);
  const [newLeadStage, setNewLeadStage] = useState<Stage>('Novo lead');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'general' | 'integrations' | 'billing'
  >('general');
  const [settingsInitialToolId, setSettingsInitialToolId] = useState<ToolId | null>(null);
  const [dialerOpen, setDialerOpen] = useState(false);
  const [callRequest, setCallRequest] = useState<CallLaunchRequest | null>(null);
  const handleStartCall = useCallback(
    (payload: {
      phone: string;
      contactLabel: string;
      leadId?: string;
      contactId?: string;
    }) => {
      setCallRequest({
        requestId: Date.now(),
        ...payload,
      });
    },
    [],
  );
  const [toast, setToast] = useState<string | null>(null);
  const [crmLoading, setCrmLoading] = useState(false);
  const [crmError, setCrmError] = useState<string | null>(null);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRatesSnapshot>(
    loadCachedExchangeRates,
  );
  const [detectedLocale, setDetectedLocale] = useState<DetectedLocaleCurrency>(
    detectLocalCurrencySync,
  );
  const [refreshingRates, setRefreshingRates] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [enterpriseStructure, setEnterpriseStructure] = useState<EnterpriseStructureSnapshot>({
    companies: [],
    branches: [],
    departments: [],
    teams: [],
    assignments: [],
    auditLogs: [],
    schemaReady: true,
    error: null,
  });
  const [goalsState, setGoalsState] = useState<GoalsStateResponse | null>(null);
  const [goalsLoading, setGoalsLoading] = useState(false);


  const [filters, setFilters] = useState<CrmFilters>({
    search: '',
    product: 'all',
    source: 'all',
    onlyUrgent: false,
  });

  // Sync Supabase auth session (PostgreSQL + Supabase Auth sole source of truth)
  useEffect(() => {
    try {
      for (const k of LEGACY_LOCAL_KEYS) {
        localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage cleanup errors
    }

    if (!supabase || !isSupabaseConfigured) return;

    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user;
      if (u) {
        const metaAvatar =
          typeof u.user_metadata?.avatar_url === 'string' && u.user_metadata.avatar_url.trim().length > 0
            ? u.user_metadata.avatar_url
            : undefined;
        setAuthUser({
          id: u.id,
          name:
            (u.user_metadata?.full_name as string) ||
            (u.email ? u.email.split('@')[0] : 'Utilizador'),
          identifier: u.email || u.id,
          avatarUrl: metaAvatar || loadStoredAvatar(u.id),
          createdAt: Date.now(),
        });
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user;
      if (u) {
        const metaAvatar =
          typeof u.user_metadata?.avatar_url === 'string' && u.user_metadata.avatar_url.trim().length > 0
            ? u.user_metadata.avatar_url
            : undefined;
        setAuthUser({
          id: u.id,
          name:
            (u.user_metadata?.full_name as string) ||
            (u.email ? u.email.split('@')[0] : 'Utilizador'),
          identifier: u.email || u.id,
          avatarUrl: metaAvatar || loadStoredAvatar(u.id),
          createdAt: Date.now(),
        });
      } else {
        sharedRealtimeManager.unsubscribeAll();
        setAuthUser(null);
        setShowWelcome(false);
        setSubscriptionState(null);
        setSubscriptionLoadedScope(null);
        setSubscriptionChecking(false);
        setOrgResolvedUserId(null);
        setSuperAdminCheckedUserId(null);
        setIsSuperAdmin(false);
        setActiveOrg(null);
        setUserOrgs([]);
        setBootstrapResult(null);
        setBootstrapDismissed(false);
        setLeads([]);
        setSettings(DEFAULT_SETTINGS);
        setCrmError(null);
        setCrmLoading(false);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const syncRemoteCrmState = useCallback(
    async (
      userId: string,
      organizationId?: string | null,
    ) => {
      if (!supabase || !isSupabaseConfigured) {
        setCrmError(
          'Supabase não está configurado neste ambiente (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY ausentes). Os dados não podem ser carregados nem gravados.',
        );
        return;
      }
      if (!isRealOrganizationUuid(organizationId)) {
        setCrmError('Organização ativa inválida. Termine sessão e volte a entrar.');
        return;
      }

      setCrmLoading(true);
      try {
        const [leadsRes, settingsRes] = await Promise.all([
          fetchSupabaseLeadsResult(userId, organizationId, null),
          fetchSupabaseSettingsResult(userId, organizationId, null),
        ]);

        const errs: string[] = [];
        if (leadsRes.leads !== null) {
          setLeads(leadsRes.leads);
        } else if (leadsRes.error) {
          errs.push(leadsRes.error);
        }

        if (settingsRes.settings) {
          setSettings((prev) => ({ ...prev, ...settingsRes.settings }));
        } else if (settingsRes.error) {
          errs.push(settingsRes.error);
        }

        setCrmError(errs.length > 0 ? errs.join(' · ') : null);
      } finally {
        setCrmLoading(false);
      }
    },
    [],
  );

  // Resolve organization + load leads & settings from PostgreSQL when authenticated
  useEffect(() => {
    if (!authUser) return;
    if (!supabase || !isSupabaseConfigured) {
      setCrmError(
        'Supabase não está configurado neste ambiente (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY ausentes). A persistência real está bloqueada.',
      );
      return;
    }
    let active = true;

    const bootstrapAndSync = async () => {
      setCrmLoading(true);
      setCrmError(null);
      const isOwnerBootstrapUser = isBootstrapOwner(authUser.id);

      let discoveredPendingInvites: PendingInvitationItem[] = [];
      if (!isOwnerBootstrapUser) {
        try {
          const invRes = await fetchMyPendingInvitations();
          if (invRes.ok && Array.isArray(invRes.data?.invitations)) {
            discoveredPendingInvites = invRes.data.invitations;
          }
        } catch {
          // Segue o fluxo normal caso a rota ainda não responda
        }
        if (!active) return;
      }

      setPendingInvitations(discoveredPendingInvites);
      setPendingInviteDismissed(false);
      setPendingInviteError(null);

      const hasPendingInvites = discoveredPendingInvites.length > 0;
      const workspace = await ensureUserWorkspaceOrganization(
        authUser.id,
        authUser.name,
        authUser.identifier,
        null,
        { autoCreatePersonal: !isOwnerBootstrapUser && !hasPendingInvites },
      );
      if (!active) return;

      setUserOrgs(workspace.organizations);

      if (!workspace.schemaReady) {
        const msg =
          workspace.error ||
          'Schema Supabase incompleto: aplique as migrations 0001 a 0010 antes de utilizar.';
        setCrmError(msg);
        setToast(msg);
      }

      const resolvedOrg = workspace.activeOrganization;
      setActiveOrg(resolvedOrg);
      setOrgResolvedUserId(authUser.id);
      if (resolvedOrg) {
        await syncRemoteCrmState(authUser.id, resolvedOrg.id);
      } else {
        setCrmLoading(false);
        if (hasPendingInvites) {
          // Utilizador convidado sem organização própria: exibe ecrã de aceitação de convite (sem checkout)
          setCrmError(null);
        } else if (isOwnerBootstrapUser && workspace.schemaReady && !workspace.error) {
          setCrmError(null);
        } else {
          const msg =
            workspace.error ||
            'Não foi possível resolver a organização ativa no Supabase. Nenhuma alteração será gravada em memória.';
          setCrmError(msg);
          setToast(msg);
        }
      }
    };

    void bootstrapAndSync();

    return () => {
      active = false;
    };
  }, [authUser?.id, authUser?.name, authUser?.identifier, syncRemoteCrmState]);

  // Check PORTAL superadmin access + load enterprise structure for selectors
  useEffect(() => {
    if (!authUser) {
      setIsSuperAdmin(false);
      setSuperAdminCheckedUserId(null);
      return;
    }
    let mounted = true;
    const checkSuperAdmin = async () => {
      if (isBootstrapOwner(authUser.id)) {
        if (mounted) {
          setIsSuperAdmin(true);
          setSuperAdminCheckedUserId(authUser.id);
        }
        return;
      }
      if (!supabase || !isSupabaseConfigured) {
        if (mounted) {
          setIsSuperAdmin(false);
          setSuperAdminCheckedUserId(authUser.id);
        }
        return;
      }
      try {
        const { data } = await supabase.rpc('is_platform_superadmin');
        if (mounted) {
          setIsSuperAdmin(data === true);
          setSuperAdminCheckedUserId(authUser.id);
        }
      } catch {
        if (mounted) {
          setIsSuperAdmin(false);
          setSuperAdminCheckedUserId(authUser.id);
        }
      }
    };
    void checkSuperAdmin();

    if (activeOrg?.id && isSupabaseConfigured && isRealOrganizationUuid(activeOrg.id)) {
      void fetchEnterpriseStructure(activeOrg.id).then((snap) => {
        if (mounted) setEnterpriseStructure(snap);
      });
      void fetchMyPermissions(activeOrg.id).then((res) => {
        if (!mounted) return;
        if (res.ok && res.data?.permissions) {
          setEffectivePermissions(res.data.permissions);
        } else if (authUser?.id) {
          setEffectivePermissions(
            resolveEffectivePermissions({
              organizationId: activeOrg.id,
              userId: authUser.id,
              rawRole: activeOrg.role || 'owner',
              isSuperAdmin: isBootstrapOwner(authUser.id),
            }),
          );
        }
      });
    } else {
      setEffectivePermissions(null);
    }
    return () => {
      mounted = false;
    };
  }, [authUser?.id, activeOrg?.id]);

  const refreshDashboardGoals = useCallback(async () => {
    if (!authUser || !activeOrg?.id || !isRealOrganizationUuid(activeOrg.id)) {
      setGoalsState(null);
      return;
    }
    setGoalsLoading(true);
    try {
      const res = await fetchGoalsState({
        organizationId: activeOrg.id,
        userId: authUser.id,
      });
      if (res.ok && res.data) {
        setGoalsState(res.data);
      }
    } finally {
      setGoalsLoading(false);
    }
  }, [authUser?.id, activeOrg?.id]);

  useEffect(() => {
    if (view === 'dashboard') {
      void refreshDashboardGoals();
    }
  }, [view, refreshDashboardGoals]);

  useRealtimeLeads({
    organizationId: activeOrg?.id,
    enabled: Boolean(authUser && isSupabaseConfigured && isRealOrganizationUuid(activeOrg?.id)),
    onSync: () => {
      if (authUser && activeOrg?.id) {
        return syncRemoteCrmState(authUser.id, activeOrg.id);
      }
    },
  });

  useRealtimeNotifications({
    organizationId: activeOrg?.id,
    userId: authUser?.id,
    enabled: Boolean(authUser && isSupabaseConfigured && isRealOrganizationUuid(activeOrg?.id)),
    onSync: () => undefined,
    onEvent: (payload) => {
      if (payload.eventType === 'INSERT' && payload.new?.title) {
        setToast(String(payload.new.title));
      }
    },
  });

  // Apply dark class from loaded CRM settings
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings]);

  // Close overlays with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedLeadId) setSelectedLeadId(null);
        else if (newLeadOpen) setNewLeadOpen(false);
        else if (settingsOpen) {
          setSettingsOpen(false);
          setSettingsInitialToolId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedLeadId, newLeadOpen, settingsOpen]);

  // Fetch live exchange rates & detect user country/currency on mount
  useEffect(() => {
    let active = true;
    const loadFx = async () => {
      const live = await fetchLiveExchangeRates();
      if (active) setExchangeRates(live);
    };
    const loadLocale = async () => {
      const loc = await detectCountryAndCurrency();
      if (active) setDetectedLocale(loc);
    };
    void loadFx();
    void loadLocale();
    const id = window.setInterval(() => {
      void loadFx();
    }, 5 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // Auto-clear toast notification
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = (msg: string) => setToast(msg);

  const ensureWriteContext = ():
    | { ok: true; userId: string; orgId: string }
    | { ok: false; error: string } => {
    if (!authUser) {
      return { ok: false, error: 'Sessão inválida. Inicie sessão novamente.' };
    }
    if (!supabase || !isSupabaseConfigured) {
      return {
        ok: false,
        error:
          'Supabase não configurado neste ambiente. Nenhuma alteração foi gravada.',
      };
    }
    if (!isRealOrganizationUuid(activeOrg?.id)) {
      return {
        ok: false,
        error:
          crmError ||
          'Organização ativa ainda não foi resolvida no Supabase. Aguarde ou recarregue a página.',
      };
    }
    return {
      ok: true,
      userId: authUser.id,
      orgId: activeOrg.id,
    };
  };

  const persistSettingsImmediately = async (
    next: CrmSettings,
    feedbackMessage?: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const res = await upsertSupabaseSettings(
      ctx.userId,
      next,
      ctx.orgId,
      null,
    );
    if (!res.ok) {
      const msg = `Erro ao guardar definições no Supabase: ${res.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setSettings(next);
    if (feedbackMessage) {
      showToast(feedbackMessage);
    }
    return { ok: true };
  };

  const handleRefreshRates = async () => {
    setRefreshingRates(true);
    try {
      const latest = await fetchLiveExchangeRates();
      setExchangeRates(latest);
      showToast(
        latest.source === 'live'
          ? 'Taxas de câmbio atualizadas em tempo real.'
          : 'A usar taxa de câmbio em cache.',
      );
    } finally {
      setRefreshingRates(false);
    }
  };

  const handleChangeCurrencyRealtime = async (
    nextCurrency: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const prevCurrency = settings.currencySymbol;
    if (!nextCurrency || prevCurrency === nextCurrency) return { ok: true };

    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    let activeSnapshot = exchangeRates;
    if (Date.now() - exchangeRates.updatedAt > 60_000 || exchangeRates.source !== 'live') {
      setRefreshingRates(true);
      try {
        activeSnapshot = await fetchLiveExchangeRates();
        setExchangeRates(activeSnapshot);
      } finally {
        setRefreshingRates(false);
      }
    }

    const now = Date.now();
    const convertedLeads: Lead[] = [];
    const nextLeads = leads.map((lead) => {
      if (!lead.estimatedValue || lead.estimatedValue <= 0) return lead;
      const convertedVal = convertCurrencyValue(
        lead.estimatedValue,
        prevCurrency,
        nextCurrency,
        activeSnapshot,
      );
      const updatedLead: Lead = {
        ...lead,
        estimatedValue: convertedVal,
        updatedAt: now,
      };
      convertedLeads.push(updatedLead);
      return updatedLead;
    });

    const nextSettings: CrmSettings = {
      ...settings,
      currencySymbol: nextCurrency,
    };

    const settingsRes = await upsertSupabaseSettings(
      ctx.userId,
      nextSettings,
      ctx.orgId,
      null,
    );
    if (!settingsRes.ok) {
      const msg = `Erro ao guardar moeda no Supabase: ${settingsRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const failedLeads: string[] = [];
    for (const item of convertedLeads) {
      const res = await upsertSupabaseLead(
        ctx.userId,
        item,
        ctx.orgId,
        null,
      );
      if (!res.ok) {
        failedLeads.push(`${item.name}: ${res.error || 'erro'}`);
      }
    }

    if (failedLeads.length > 0) {
      const msg = `Moeda guardada, mas falha ao converter ${failedLeads.length} lead(s) no Supabase: ${failedLeads[0]}`;
      setCrmError(msg);
      showToast(msg);
      setSettings(nextSettings);
      await syncRemoteCrmState(ctx.userId, ctx.orgId);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads(nextLeads);
    setSettings(nextSettings);
    showToast(`Moeda convertida para ${nextCurrency} e guardada no Supabase.`);
    return { ok: true };
  };

  const urgentCount = useMemo(() => {
    const now = Date.now();
    const endDay = getEndOfToday(now);
    return leads.filter((l) => {
      if (isTerminalStage(l.stage)) return false;
      if (l.next && l.next.t <= endDay) return true;
      const idle = getIdleDays(l, now);
      if (idle !== null && idle >= 5) return true;
      if (getConsecutiveFails(l) >= 3) return true;
      return false;
    }).length;
  }, [leads]);

  const agendaCount = useMemo(() => {
    return leads.filter((l) => l.next !== null && !isTerminalStage(l.stage)).length;
  }, [leads]);

  const effectiveOrgPerms = isSuperAdmin || (authUser && isBootstrapOwner(authUser.id))
    ? null
    : effectivePermissions;

  const canCreateLead = !effectiveOrgPerms || hasPermission(effectiveOrgPerms, 'crm', 'create');
  const canEditLead = !effectiveOrgPerms || hasPermission(effectiveOrgPerms, 'crm', 'edit');
  const canDeleteLead = !effectiveOrgPerms || hasPermission(effectiveOrgPerms, 'crm', 'delete');
  const canExportCsv = !effectiveOrgPerms || hasPermission(effectiveOrgPerms, 'crm', 'export');

  useEffect(() => {
    if (!authUser || !effectiveOrgPerms) return;
    if (!canViewNavItem(effectiveOrgPerms, view, false)) {
      const nextView = getAuthorizedFallbackView(effectiveOrgPerms, false);
      if (nextView !== view) setView(nextView);
    }
  }, [authUser, effectiveOrgPerms, view]);

  const scopedLeads = useMemo(() => {
    if (!authUser) return leads;
    return filterRecordsByScope(
      leads as Array<Lead & { ownerUserId?: string | null; createdBy?: string | null }>,
      effectiveOrgPerms,
      'crm',
      authUser.id,
    ) as Lead[];
  }, [leads, effectiveOrgPerms, authUser]);

  const filteredLeads = useMemo(() => {
    const now = Date.now();
    const q = filters.search.trim().toLowerCase();

    return scopedLeads.filter((lead) => {
      if (q) {
        const hay = `${lead.name} ${lead.contact} ${lead.phone} ${lead.product} ${lead.generalNotes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filters.product !== 'all' && lead.product !== filters.product) {
        return false;
      }
      if (filters.source !== 'all' && lead.source !== filters.source) {
        return false;
      }
      if (filters.onlyUrgent) {
        if (isTerminalStage(lead.stage)) return false;
        const timing = getActionTiming(lead.next, now);
        const idle = getIdleDays(lead, now);
        const fails = getConsecutiveFails(lead);
        const isUrgent =
          timing === 'overdue' ||
          timing === 'today' ||
          fails >= 2 ||
          (idle !== null && idle >= 5);
        if (!isUrgent) return false;
      }
      return true;
    });
  }, [scopedLeads, filters]);

  const availableProducts = useMemo(() => {
    return Array.from(
      new Set([...settings.products, ...leads.map((l) => l.product)]),
    ).filter(Boolean);
  }, [settings.products, leads]);

  const availableSources = useMemo(() => {
    return Array.from(
      new Set([...settings.sources, ...leads.map((l) => l.source)]),
    ).filter(Boolean);
  }, [settings.sources, leads]);

  const selectedLead = useMemo(
    () =>
      leads.find((l) => String(l.id) === String(selectedLeadId)) || null,
    [leads, selectedLeadId],
  );

  const syncLeadClientRecord = async (
    lead: Lead,
    ctx: { userId: string; orgId: string },
  ): Promise<{ ok: boolean; clientId: string; error?: string }> => {
    const clientId = lead.clientId || `cli-${lead.id}`;
    const res = await upsertSupabaseClient(
      {
        id: clientId,
        organizationId: ctx.orgId,
        createdByUserId: ctx.userId,
        name: lead.name,
        primaryContactName: lead.contact || undefined,
        phone: lead.phone,
        email: lead.email,
        status:
          lead.stage === 'Ganho'
            ? 'active'
            : lead.stage === 'Perdido'
              ? 'inactive'
              : 'prospect',
        notes: lead.generalNotes,
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
      },
      null,
    );
    return { ok: res.ok, clientId, error: res.error };
  };

  const handleCreateLead = async (
    lead: Lead,
  ): Promise<{ ok: boolean; error?: string }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const clientRes = await syncLeadClientRecord(lead, ctx);
    if (!clientRes.ok) {
      const msg = `Erro ao gravar cliente no Supabase: ${clientRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const enrichedLead: Lead = {
      ...lead,
      organizationId: ctx.orgId,
      clientId: clientRes.clientId,
    };

    const leadRes = await upsertSupabaseLead(
      ctx.userId,
      enrichedLead,
      ctx.orgId,
      null,
    );
    if (!leadRes.ok) {
      const msg = `Erro ao gravar lead no Supabase: ${leadRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads((prev) => [
      enrichedLead,
      ...prev.filter((l) => String(l.id) !== String(enrichedLead.id)),
    ]);
    showToast(`Lead "${lead.name}" gravado no Supabase.`);
    return { ok: true };
  };

  const handleUpdateLead = async (
    updated: Lead,
  ): Promise<{ ok: boolean; error?: string }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const clientRes = await syncLeadClientRecord(updated, ctx);
    if (!clientRes.ok) {
      const msg = `Erro ao atualizar cliente no Supabase: ${clientRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const enriched: Lead = {
      ...updated,
      organizationId: ctx.orgId,
      clientId: clientRes.clientId,
    };

    const leadRes = await upsertSupabaseLead(
      ctx.userId,
      enriched,
      ctx.orgId,
      null,
    );
    if (!leadRes.ok) {
      const msg = `Erro ao atualizar lead no Supabase: ${leadRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(enriched.id) ? enriched : l)),
    );
    return { ok: true };
  };

  const handleDeleteLead = async (
    leadId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const target = leads.find((l) => String(l.id) === String(leadId));
    const delRes = await deleteSupabaseLead(
      ctx.userId,
      leadId,
      ctx.orgId,
      null,
    );
    if (!delRes.ok) {
      const msg = `Erro ao eliminar lead no Supabase: ${delRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads((prev) => prev.filter((l) => String(l.id) !== String(leadId)));
    setSelectedLeadId(null);
    if (target) {
      showToast(`Lead "${target.name}" eliminado do Supabase.`);
    }
    return { ok: true };
  };

  const handleMoveStage = async (leadId: string, newStage: Stage) => {
    const target = leads.find((l) => String(l.id) === String(leadId));
    if (!target || target.stage === newStage) return;

    const movedLead: Lead = {
      ...target,
      stage: newStage,
      updatedAt: Date.now(),
    };
    const res = await handleUpdateLead(movedLead);
    if (res.ok) {
      showToast(`"${movedLead.name}" movido para ${newStage}.`);
    }
  };

  const handleLogContact = async (
    leadId: string,
    channel: Channel,
    result: ContactResult,
    note: string,
    appointmentTs: number | null,
    clientContact?: Omit<ClientContact, 'id' | 'createdAt'>,
    leadOverride?: Lead,
  ): Promise<{ ok: boolean; error?: string; updatedLead?: Lead }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const targetLead =
      leadOverride || leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) {
      return { ok: false, error: 'Lead não encontrado.' };
    }

    const now = Date.now();
    const newEvent: LeadEvent = {
      id: `ev-${now}-${Math.random().toString(36).slice(2, 6)}`,
      t: now,
      type: channel,
      res: result,
      note,
      appt: appointmentTs,
    };

    let nextAction = targetLead.next;
    let nextStage = targetLead.stage;

    if (result === 'Não atendeu' || result === 'Visto sem resposta') {
      nextAction = { t: now + DAY_MS, label: 'Tentar de novo' };
    } else if (result === 'Marcou' && appointmentTs !== null) {
      nextAction = {
        t: appointmentTs,
        label: 'Visita/reunião marcada',
        topic: note || targetLead.next?.topic,
      };
      nextStage = 'Visita agendada';
    } else if (result === 'Recusou') {
      nextAction = null;
      nextStage = 'Perdido';
    } else {
      nextAction = { t: now + 2 * DAY_MS, label: 'Follow-up' };
      if (nextStage === 'Novo lead') {
        nextStage = 'Contactado';
      }
    }

    const addedContact: ClientContact | null = clientContact
      ? {
          ...clientContact,
          id: `cc-${now}-${Math.random().toString(36).slice(2, 6)}`,
          createdAt: now,
        }
      : null;

    const updatedLead: Lead = {
      ...targetLead,
      organizationId: ctx.orgId,
      contact: targetLead.contact || addedContact?.name || '',
      phone: targetLead.phone || addedContact?.phone || '',
      email: targetLead.email || addedContact?.email,
      contacts: addedContact
        ? [...(targetLead.contacts || []), addedContact]
        : targetLead.contacts,
      stage: nextStage,
      next: nextAction,
      updatedAt: now,
      events: [...targetLead.events, newEvent],
    };

    // Ordem estrita de FK: lead -> lead_event -> activity -> appointment
    const leadRes = await upsertSupabaseLead(
      ctx.userId,
      updatedLead,
      ctx.orgId,
      null,
    );
    if (!leadRes.ok) {
      const msg = `Erro ao gravar lead no Supabase: ${leadRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const evRes = await insertSupabaseEvent(ctx.userId, leadId, newEvent, ctx.orgId);
    if (!evRes.ok) {
      const msg = `Erro ao gravar evento de contacto no Supabase: ${evRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const actType =
      channel === 'Chamada'
        ? 'call'
        : channel === 'WhatsApp'
          ? 'whatsapp'
          : channel === 'Email'
            ? 'email'
            : channel === 'Visita'
              ? 'visit'
              : 'note';
    const actRes = await upsertSupabaseActivity(
      {
        id: `act-${newEvent.id}`,
        organizationId: ctx.orgId,
        leadId: targetLead.id,
        clientId: targetLead.clientId,
        assignedUserId: ctx.userId,
        type: actType,
        title: `${channel} · ${result} (${targetLead.name})`,
        description: note || undefined,
        status: 'completed',
        priority: 'medium',
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      null,
    );
    if (!actRes.ok) {
      const msg = `Erro ao gravar atividade no Supabase: ${actRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    if (result === 'Marcou' && appointmentTs !== null) {
      const apptRes = await upsertSupabaseAppointment(
        {
          id: `appt-${newEvent.id}`,
          organizationId: ctx.orgId,
          leadId: targetLead.id,
          clientId: targetLead.clientId,
          organizerUserId: ctx.userId,
          title: `Compromisso com ${targetLead.name}`,
          description: note || undefined,
          channel,
          startsAt: appointmentTs,
          status: 'scheduled',
          createdAt: now,
          updatedAt: now,
        },
        null,
      );
      if (!apptRes.ok) {
        const msg = `Erro ao gravar compromisso no Supabase: ${apptRes.error || 'falha desconhecida'}`;
        setCrmError(msg);
        showToast(msg);
        return { ok: false, error: msg };
      }
    }

    setCrmError(null);
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );
    showToast(`Contacto gravado no Supabase (${channel}: ${result}).`);
    return { ok: true, updatedLead };
  };

  const handleSaveClientContact = async (
    leadId: string,
    clientContact: Omit<ClientContact, 'id' | 'createdAt'>,
    leadOverride?: Lead,
  ): Promise<{ ok: boolean; error?: string; updatedLead?: Lead }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const targetLead =
      leadOverride || leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) {
      return { ok: false, error: 'Lead não encontrado.' };
    }

    const now = Date.now();
    const created: ClientContact = {
      ...clientContact,
      id: `cc-${now}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now,
    };

    const updatedLead: Lead = {
      ...targetLead,
      organizationId: ctx.orgId,
      contact: targetLead.contact || created.name,
      phone: targetLead.phone || created.phone,
      email: targetLead.email || created.email,
      contacts: [...(targetLead.contacts || []), created],
      updatedAt: now,
    };

    const res = await upsertSupabaseLead(
      ctx.userId,
      updatedLead,
      ctx.orgId,
      null,
    );
    if (!res.ok) {
      const msg = `Erro ao gravar contacto do cliente no Supabase: ${res.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );
    showToast(`Contacto "${created.name}" gravado em ${targetLead.name}.`);
    return { ok: true, updatedLead };
  };

  const handleSaveContactNote = async (
    leadId: string,
    note: string,
    leadOverride?: Lead,
  ): Promise<{ ok: boolean; error?: string; updatedLead?: Lead }> => {
    const ctx = ensureWriteContext();
    if (!ctx.ok) {
      setCrmError(ctx.error);
      showToast(ctx.error);
      return ctx;
    }

    const targetLead =
      leadOverride || leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) {
      return { ok: false, error: 'Lead não encontrado.' };
    }

    const now = Date.now();
    const newEvent: LeadEvent = {
      id: `ev-${now}-${Math.random().toString(36).slice(2, 6)}`,
      t: now,
      type: 'Nota',
      res: 'Nota guardada',
      note,
      appt: null,
    };

    const updatedLead: Lead = {
      ...targetLead,
      organizationId: ctx.orgId,
      updatedAt: now,
      events: [...targetLead.events, newEvent],
    };

    const leadRes = await upsertSupabaseLead(
      ctx.userId,
      updatedLead,
      ctx.orgId,
      null,
    );
    if (!leadRes.ok) {
      const msg = `Erro ao gravar lead no Supabase: ${leadRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const evRes = await insertSupabaseEvent(ctx.userId, leadId, newEvent, ctx.orgId);
    if (!evRes.ok) {
      const msg = `Erro ao gravar nota no Supabase: ${evRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    const actRes = await upsertSupabaseActivity(
      {
        id: `act-${newEvent.id}`,
        organizationId: ctx.orgId,
        leadId: targetLead.id,
        clientId: targetLead.clientId,
        assignedUserId: ctx.userId,
        type: 'note',
        title: `Nota em ${targetLead.name}`,
        description: note,
        status: 'completed',
        priority: 'low',
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      },
      null,
    );
    if (!actRes.ok) {
      const msg = `Erro ao gravar atividade da nota no Supabase: ${actRes.error || 'falha desconhecida'}`;
      setCrmError(msg);
      showToast(msg);
      return { ok: false, error: msg };
    }

    setCrmError(null);
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );
    showToast('Nota do contacto gravada no Supabase.');
    return { ok: true, updatedLead };
  };

  const currentSubscriptionScope = authUser
    ? `${authUser.id}:${activeOrg?.id || 'none'}`
    : null;

  const refreshSubscription = useCallback(async (showSpinner = false) => {
    if (!authUser) {
      setSubscriptionState(null);
      setSubscriptionLoadedScope(null);
      setSubscriptionChecking(false);
      return;
    }
    const orgId = activeOrg?.id || authUser.id;
    const scopeKey = `${authUser.id}:${activeOrg?.id || 'none'}`;
    if (showSpinner) setSubscriptionChecking(true);
    try {
      const payload = await fetchSubscriptionState({
        organizationId: orgId,
        userId: authUser.id,
      });
      setSubscriptionState(payload);
      setSubscriptionLoadedScope(scopeKey);
    } finally {
      setSubscriptionChecking(false);
    }
  }, [authUser, activeOrg?.id]);

  useEffect(() => {
    if (!authUser || orgResolvedUserId !== authUser.id) return;
    void refreshSubscription(subscriptionLoadedScope !== currentSubscriptionScope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.id, activeOrg?.id, orgResolvedUserId]);

  useEffect(() => {
    const onSubUpdated = () => {
      void refreshSubscription(false);
    };
    window.addEventListener('abizmar:subscription-updated', onSubUpdated);
    return () =>
      window.removeEventListener('abizmar:subscription-updated', onSubUpdated);
  }, [refreshSubscription]);

  const handleAuthenticated = (
    user: AuthUser,
    meta?: { isNewSignup?: boolean },
  ) => {
    setAuthUser({
      ...user,
      avatarUrl: user.avatarUrl || loadStoredAvatar(user.id),
    });
    if (user.name) {
      setSettings((prev) => ({ ...prev, sellerName: user.name }));
    }
    // O gate obrigatório de subscrição decide se encaminha para Onboarding, Bloqueio ou Boas-vindas/Workspace
    setShowWelcome(!meta?.isNewSignup);
  };

  const handleLogout = () => {
    sharedRealtimeManager.unsubscribeAll();
    setAuthUser(null);
    setShowWelcome(false);
    setSubscriptionState(null);
    setSubscriptionLoadedScope(null);
    setSubscriptionChecking(false);
    setOrgResolvedUserId(null);
    setSuperAdminCheckedUserId(null);
    setIsSuperAdmin(false);
    setActiveOrg(null);
    setLeads([]);
    setSettings(DEFAULT_SETTINGS);
    setUserOrgs([]);
    setBootstrapResult(null);
    setBootstrapDismissed(false);
    setCrmError(null);
    setCrmLoading(false);
    setSelectedLeadId(null);
    setPendingInvitations([]);
    setPendingInviteDismissed(false);
    setAcceptingInviteId(null);
    setPendingInviteError(null);
    try {
      window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    } catch {
      // ignora erro de acesso a sessionStorage
    }
    if (supabase && isSupabaseConfigured) {
      void supabase.auth.signOut();
    }
  };

  const existingOlharOrg = useMemo(
    () => findExistingOlharOrganization(userOrgs),
    [userOrgs],
  );

  const showOlharBootstrapBanner = Boolean(
    isSupabaseConfigured &&
      authUser &&
      isBootstrapOwner(authUser.id) &&
      !bootstrapDismissed &&
      (!existingOlharOrg || bootstrapResult),
  );

  const handleBootstrapResult = async (result: BootstrapExecutionResult) => {
    setBootstrapResult(result);
    if (result.organizations && result.organizations.length > 0) {
      setUserOrgs(result.organizations);
    }
    if (result.organization && result.organizationId && authUser) {
      setActiveOrg(result.organization);
      setCrmError(null);
      await syncRemoteCrmState(authUser.id, result.organizationId);
      setToast(
        result.alreadyExists
          ? 'Organização Abizmar selecionada como organização ativa.'
          : 'Organização Abizmar criada e selecionada como organização ativa.',
      );
    } else if (result.error) {
      setToast(result.error);
    }
  };

  const handleOpenNewLead = (stage: Stage = 'Novo lead') => {
    setNewLeadStage(stage);
    setNewLeadOpen(true);
  };

  const handleApplyCrmMutations = async (mutations: CrmAiMutation[]) => {
    const validChannels: Channel[] = ['Chamada', 'WhatsApp', 'Visita', 'Email', 'Nota'];
    const validResults: ContactResult[] = [
      'Atendeu',
      'Não atendeu',
      'Respondeu',
      'Visto sem resposta',
      'Marcou',
      'Recusou',
      'Nota guardada',
    ];

    const workingLeads = [...leads];

    for (const mut of mutations) {
      if (mut.type === 'create_lead') {
        const now = Date.now();
        const validStage: Stage = (STAGES as string[]).includes(mut.stage || '')
          ? (mut.stage as Stage)
          : 'Novo lead';
        const created: Lead = {
          id: `lead-${now}-${Math.random().toString(36).slice(2, 6)}`,
          name: mut.name,
          contact: mut.contact || '',
          phone: mut.phone || '',
          email: mut.email || undefined,
          contacts: [],
          product: mut.product || settings.products[0] || 'Serviço Principal',
          stage: validStage,
          source: mut.source || settings.sources[0] || 'Outro',
          estimatedValue: mut.estimatedValue,
          generalNotes: mut.generalNotes || undefined,
          createdAt: now,
          updatedAt: now,
          events: [],
          next: null,
        };
        const res = await handleCreateLead(created);
        if (res.ok) {
          workingLeads.unshift({
            ...created,
            organizationId: activeOrg?.id,
            clientId: `cli-${created.id}`,
          });
        }
      } else if (mut.type === 'log_event') {
        const target =
          workingLeads.find((l) => String(l.id) === String(mut.leadId)) ||
          workingLeads.find((l) => l.name.toLowerCase() === mut.leadName.toLowerCase());
        if (target) {
          const ch: Channel = validChannels.includes(mut.channel as Channel)
            ? (mut.channel as Channel)
            : 'Nota';
          const resType: ContactResult = validResults.includes(mut.result as ContactResult)
            ? (mut.result as ContactResult)
            : 'Nota guardada';
          const out =
            ch === 'Nota' && resType === 'Nota guardada'
              ? await handleSaveContactNote(target.id, mut.note, target)
              : await handleLogContact(
                  target.id,
                  ch,
                  resType,
                  mut.note,
                  mut.appointmentTs ?? null,
                  undefined,
                  target,
                );
          if (out.ok && out.updatedLead) {
            const idx = workingLeads.findIndex((l) => l.id === target.id);
            if (idx >= 0) workingLeads[idx] = out.updatedLead;
          }
        }
      } else if (mut.type === 'add_contact') {
        const target =
          workingLeads.find((l) => String(l.id) === String(mut.leadId)) ||
          workingLeads.find((l) => l.name.toLowerCase() === mut.leadName.toLowerCase());
        if (target) {
          const ch: Channel = validChannels.includes(mut.preferredChannel as Channel)
            ? (mut.preferredChannel as Channel)
            : 'WhatsApp';
          const out = await handleSaveClientContact(
            target.id,
            {
              name: mut.contactName,
              phone: mut.phone,
              email: mut.email,
              role: mut.role,
              preferredChannel: ch,
            },
            target,
          );
          if (out.ok && out.updatedLead) {
            const idx = workingLeads.findIndex((l) => l.id === target.id);
            if (idx >= 0) workingLeads[idx] = out.updatedLead;
          }
        }
      }
    }
  };

  if (inviteToken) {
    const clearInviteParam = () => {
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : '') + url.hash);
        try {
          window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
        } catch {
          // ignora erro de acesso a sessionStorage
        }
      }
      setInviteToken(null);
    };
    return (
      <InviteAcceptScreen
        token={inviteToken}
        onAccepted={() => {
          clearInviteParam();
          if (typeof window !== 'undefined') {
            window.location.reload();
          }
        }}
        onDismiss={clearInviteParam}
      />
    );
  }

  if (!authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const handleAcceptPendingInvite = async (invitationId: string) => {
    setAcceptingInviteId(invitationId);
    setPendingInviteError(null);
    const res = await acceptPendingInvitationById({ invitationId });
    setAcceptingInviteId(null);
    if (!res.ok) {
      setPendingInviteError(
        res.error || 'Não foi possível aceitar o convite neste momento.',
      );
      return;
    }
    try {
      window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    } catch {
      // ignora erro de acesso a sessionStorage
    }
    setPendingInvitations([]);
    setPendingInviteDismissed(true);
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  const renderPendingInvitationsScreen = () => (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#f4f49e] px-4 py-8 text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <div className="w-full max-w-lg rounded-3xl border border-[#6a381f]/20 bg-[#ffffb3] p-6 shadow-xl sm:p-8 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div className="mb-5 flex justify-center">
          <span className="block w-[190px] overflow-hidden sm:w-[220px]">
            <img
              src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
              alt="Abizmar CRM"
              className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
            />
          </span>
        </div>

        <h1 className="text-center font-display text-xl font-extrabold sm:text-2xl">
          Tem {pendingInvitations.length === 1 ? 'um convite pendente' : `${pendingInvitations.length} convites pendentes`}
        </h1>
        <p className="mt-2 text-center text-sm opacity-80">
          O acesso à organização utiliza a subscrição já existente da empresa. Não precisa de escolher plano, ativar período experimental nem inserir dados de pagamento.
        </p>

        {pendingInviteError && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-semibold text-red-700 dark:text-red-300">
            {pendingInviteError}
          </div>
        )}

        <div className="mt-5 space-y-3">
          {pendingInvitations.map((inv) => (
            <div
              key={inv.id}
              className="rounded-2xl border border-[#6a381f]/20 bg-[#f4f49e]/60 p-4 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/60"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-extrabold">{inv.organizationName}</p>
                  <p className="text-xs opacity-75">
                    Função atribuída: <strong>{inv.roleLabel}</strong>
                  </p>
                </div>
                <span className="rounded-full bg-[#6a381f]/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]">
                  Sem checkout
                </span>
              </div>
              {inv.message && (
                <p className="mt-2 rounded-xl bg-white/50 px-3 py-2 text-xs italic opacity-85 dark:bg-black/20">
                  “{inv.message}”
                </p>
              )}
              <button
                type="button"
                disabled={acceptingInviteId === inv.id}
                onClick={() => void handleAcceptPendingInvite(inv.id)}
                className="mt-3 w-full cursor-pointer rounded-xl bg-[#6a381f] px-4 py-2.5 text-sm font-bold text-[#ffffb3] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                {acceptingInviteId === inv.id
                  ? 'A entrar na organização...'
                  : 'Aceitar convite e entrar'}
              </button>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {activeOrg && (
            <button
              type="button"
              onClick={() => setPendingInviteDismissed(true)}
              className="cursor-pointer rounded-xl border border-[#6a381f]/25 px-4 py-2 text-xs font-bold hover:bg-[#f4f49e]/70 dark:border-[#ffffb3]/25 dark:hover:bg-[#1a0e08]"
            >
              Continuar em {activeOrg.name}
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="cursor-pointer rounded-xl border border-[#6a381f]/25 px-4 py-2 text-xs font-bold hover:bg-[#f4f49e]/70 dark:border-[#ffffb3]/25 dark:hover:bg-[#1a0e08]"
          >
            Terminar sessão
          </button>
        </div>
      </div>
    </div>
  );

  // Gate obrigatório centralizado de subscrição (Super Admin nunca é bloqueado)
  const isVerifiedSuperAdmin =
    isBootstrapOwner(authUser.id) ||
    isSuperAdmin ||
    subscriptionState?.accessCheck?.accessDecision === 'superadmin_bypass';

  if (!isVerifiedSuperAdmin) {
    if (
      orgResolvedUserId === authUser.id &&
      !activeOrg &&
      pendingInvitations.length > 0 &&
      !pendingInviteDismissed
    ) {
      return renderPendingInvitationsScreen();
    }

    const waitingForGateCheck =
      superAdminCheckedUserId !== authUser.id ||
      orgResolvedUserId !== authUser.id ||
      subscriptionLoadedScope !== currentSubscriptionScope ||
      !subscriptionState;

    if (waitingForGateCheck) {
      return (
        <div className="flex min-h-dvh flex-col items-center justify-center bg-[#f4f49e] px-4 py-8 text-center text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
          <div className="mb-5 inline-flex items-center justify-center overflow-hidden rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] px-5 py-3 shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]">
            <span className="block w-[200px] overflow-hidden sm:w-[230px]">
              <img
                src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
                alt="Abizmar CRM"
                className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
              />
            </span>
          </div>
          <p className="font-display text-sm font-bold">
            A validar subscrição e permissões da organização...
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-4 cursor-pointer rounded-xl border border-[#6a381f]/25 px-4 py-2 text-xs font-bold hover:bg-[#ffffb3] dark:border-[#ffffb3]/25 dark:hover:bg-[#24140b]"
          >
            Terminar sessão
          </button>
        </div>
      );
    }

    const accessCheck = subscriptionState.accessCheck;
    if (!accessCheck.workspaceAllowed) {
      if (pendingInvitations.length > 0 && !pendingInviteDismissed) {
        return renderPendingInvitationsScreen();
      }

      if (
        accessCheck.accessDecision === 'onboarding_required' &&
        !accessCheck.isInvitedMember
      ) {
        return (
          <SubscriptionOnboardingScreen
            organizationId={activeOrg?.id || authUser.id}
            userName={authUser.name}
            exchangeRates={exchangeRates}
            detectedLocale={detectedLocale}
            onComplete={() => {
              setShowWelcome(true);
              void refreshSubscription(true);
            }}
            onLogout={handleLogout}
          />
        );
      }

      return (
        <SubscriptionAccessBlockedScreen
          accessCheck={accessCheck}
          organizationName={activeOrg?.name}
          userName={authUser.name}
          retrying={subscriptionChecking}
          onRetry={() => {
            void refreshSubscription(true);
          }}
          onLogout={handleLogout}
        />
      );
    }
  }

  if (showWelcome) {
    return (
      <WelcomeScreen
        userName={authUser.name}
        onContinue={() => setShowWelcome(false)}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-[#f4f49e] text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <TopBar
        view={view}
        onChangeView={setView}
        onOpenNewLead={() => handleOpenNewLead('Novo lead')}
        onOpenSettings={(tab) => {
          setSettingsInitialTab(tab || 'general');
          setSettingsInitialToolId(null);
          setSettingsOpen(true);
        }}
        onOpenDialer={() => setDialerOpen(true)}
        onLogout={handleLogout}
        onAvatarUpdated={(nextAvatarUrl) => {
          setAuthUser((prev) => (prev ? { ...prev, avatarUrl: nextAvatarUrl } : prev));
        }}
        authUser={authUser}
        urgentCount={urgentCount}
        agendaCount={agendaCount}
        isSuperAdmin={isVerifiedSuperAdmin}
        effectivePermissions={isVerifiedSuperAdmin ? null : effectivePermissions}
      />

      {showOlharBootstrapBanner && authUser && (
        <OlharOrgBootstrapBanner
          authenticatedEmail={authUser.identifier}
          authenticatedUserId={authUser.id}
          result={bootstrapResult}
          hasExistingOrg={Boolean(existingOlharOrg)}
          onResult={(res) => {
            void handleBootstrapResult(res);
          }}
          onDismiss={() => setBootstrapDismissed(true)}
        />
      )}

      {(crmLoading || crmError) && (
        <div className="mx-auto max-w-[1440px] px-4 pt-3 sm:px-6">
          {crmError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-2.5 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
            >
              <span>{crmError}</span>
              {authUser && activeOrg?.id && isSupabaseConfigured && (
                <button
                  type="button"
                  onClick={() => {
                    void syncRemoteCrmState(
                      authUser.id,
                      activeOrg.id,
                    );
                  }}
                  className="cursor-pointer rounded-md border border-[#9A3412]/30 px-2.5 py-1 text-[11px] font-bold hover:bg-[#9A3412]/10 dark:border-[#FED7AA]/30"
                >
                  Tentar novamente
                </button>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] px-4 py-2 text-xs font-medium text-[#6a381f]/80 dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/80">
              A sincronizar dados com o Supabase...
            </div>
          )}
        </div>
      )}

      {!['dashboard', 'empresas', 'ai', 'comunicacao', 'metas', 'relatorios', 'portal'].includes(view) && (
        <>
          <TodaySummary
            leads={leads}
            settings={settings}
            onSelectTodayView={() => setView('hoje')}
          />

          <Toolbar
            filters={filters}
            onChangeFilters={setFilters}
            products={availableProducts}
            sources={availableSources}
            theme={settings.theme}
            onToggleTheme={() => {
              const nextSettings: CrmSettings = {
                ...settings,
                theme: settings.theme === 'dark' ? 'light' : 'dark',
              };
              void persistSettingsImmediately(nextSettings);
            }}
            onExportCsv={() => {
              if (!canExportCsv) return;
              exportLeadsToCsv(filteredLeads, settings);
              if (activeOrg?.id) {
                void logTeamAuditEvent({
                  organizationId: activeOrg.id,
                  action: 'data_exported',
                  summary: `Exportação CSV de ${filteredLeads.length} leads.`,
                  metadata: { count: filteredLeads.length, format: 'csv' },
                });
              }
              showToast('Ficheiro CSV exportado.');
            }}
            totalMatching={filteredLeads.length}
            totalLeads={scopedLeads.length}
            settings={settings}
            canExportCsv={canExportCsv}
          />
        </>
      )}

      {view === 'dashboard' && (
        <DashboardView
          leads={leads}
          settings={settings}
          urgentCount={urgentCount}
          agendaCount={agendaCount}
          companiesCount={enterpriseStructure.companies.length}
          branchesCount={enterpriseStructure.branches.length}
          goalsMetrics={goalsState?.metrics ?? null}
          goalsLoading={goalsLoading}
          goalsSchemaReady={goalsState?.schemaReady ?? true}
          goalsWarning={goalsState?.warning}
          goalsCount={
            (goalsState?.goals || []).filter(
              (g) => g.goalKind === 'financial' && !g.archivedAt,
            ).length
          }
          paidRevenuesCount={
            (goalsState?.revenues || []).filter(
              (r) => r.paymentStatus === 'paid' || r.receivedAmount > 0,
            ).length
          }
          upcomingRevenuesCount={
            (goalsState?.revenues || []).filter((r) =>
              ['pending', 'partial', 'invoiced', 'closed', 'overdue'].includes(
                r.paymentStatus,
              ),
            ).length
          }
          onRefreshGoals={() => {
            void refreshDashboardGoals();
          }}
          onNavigate={setView}
          subscription={subscriptionState?.subscription ?? null}
          trialStatus={subscriptionState?.trialStatus ?? null}
          onOpenBilling={() => {
            setSettingsInitialTab(isVerifiedSuperAdmin ? 'general' : 'billing');
            setSettingsInitialToolId(null);
            setSettingsOpen(true);
          }}
          isSuperAdmin={isVerifiedSuperAdmin}
          exchangeRates={exchangeRates}
          detectedLocale={detectedLocale}
        />
      )}

      {view === 'funil' && (
        <KanbanBoard
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onMoveStage={(leadId, newStage) => {
            if (!canEditLead) return;
            void handleMoveStage(leadId, newStage);
          }}
          onOpenNewLeadWithStage={handleOpenNewLead}
          canCreateLead={canCreateLead}
          canEditLead={canEditLead}
        />
      )}

      {view === 'hoje' && (
        <TodayAgendaView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onOpenNewLead={() => handleOpenNewLead('Novo lead')}
          onStartCall={handleStartCall}
        />
      )}

      {view === 'agenda' && (
        <AgendaView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onUpdateLead={handleUpdateLead}
          onStartCall={handleStartCall}
        />
      )}

      {view === 'lista' && (
        <LeadsTableView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onOpenNewLead={() => handleOpenNewLead('Novo lead')}
          onStartCall={handleStartCall}
          canCreateLead={canCreateLead}
        />
      )}

      {(view === 'brain' || view === 'ai' || view === 'comunicacao') && (
        <AbizmarBrainWorkspace
          authUser={authUser}
          activeOrg={activeOrg}
          leads={leads}
          settings={settings}
          enterpriseStructure={enterpriseStructure}
          isSupabaseClientConfigured={isSupabaseConfigured}
          initialSection={
            view === 'comunicacao'
              ? 'communication'
              : view === 'ai'
                ? 'agents'
                : 'chat'
          }
          onSelectLead={setSelectedLeadId}
          onCreateLead={handleCreateLead}
          onApplyCrmMutations={(mutations) => {
            void handleApplyCrmMutations(mutations);
          }}
          onOpenConnectTools={() => {
            setSettingsInitialTab('integrations');
            setSettingsInitialToolId(null);
            setSettingsOpen(true);
          }}
          onNavigateView={setView}
          effectivePermissions={isVerifiedSuperAdmin ? null : effectivePermissions}
        />
      )}

      {view === 'campanhas' && (
        <CampanhasView
          leads={leads}
          settings={settings}
          storageScope={activeOrg?.id || authUser.id}
          organizationId={activeOrg?.id}
          userId={authUser.id}
          onOpenConnectTool={(toolId) => {
            setSettingsInitialTab('integrations');
            setSettingsInitialToolId(toolId);
            setSettingsOpen(true);
          }}
        />
      )}

      {view === 'empresas' && (
        <EnterpriseCenter
          authUser={authUser}
          organizationId={activeOrg?.id}
          leads={leads}
          settings={settings}
          effectivePermissions={isVerifiedSuperAdmin ? null : effectivePermissions}
          onStructureChanged={setEnterpriseStructure}
        />
      )}

      {view === 'metas' && (
        <GoalsAndBillingCenter
          authUser={authUser}
          organizationId={activeOrg?.id}
          settings={settings}
          exchangeRates={exchangeRates}
          refreshingRates={refreshingRates}
          onRefreshRates={() => {
            void handleRefreshRates();
          }}
        />
      )}

      {view === 'relatorios' && (
        <ReportsCenter
          authUser={authUser}
          organizationId={activeOrg?.id}
          settings={settings}
          effectivePermissions={isVerifiedSuperAdmin ? null : effectivePermissions}
        />
      )}

      {view === 'portal' && (
        <PortalAdminCenter
          authUser={authUser}
          organizationId={activeOrg?.id}
        />
      )}

      <LeadDrawer
        lead={selectedLead}
        settings={settings}
        enterprise={{
          companies: enterpriseStructure.companies,
          branches: enterpriseStructure.branches,
          departments: enterpriseStructure.departments,
          teams: enterpriseStructure.teams,
        }}
        onClose={() => setSelectedLeadId(null)}
        onUpdateLead={handleUpdateLead}
        onDeleteLead={handleDeleteLead}
        onLogContact={handleLogContact}
        onSaveContactNote={handleSaveContactNote}
        onSaveClientContact={handleSaveClientContact}
        onStartCall={handleStartCall}
        canEditLead={canEditLead}
        canDeleteLead={canDeleteLead}
      />

      <NewLeadModal
        isOpen={newLeadOpen}
        defaultStage={newLeadStage}
        settings={settings}
        enterprise={{
          companies: enterpriseStructure.companies,
          branches: enterpriseStructure.branches,
          departments: enterpriseStructure.departments,
          teams: enterpriseStructure.teams,
        }}
        onClose={() => setNewLeadOpen(false)}
        onCreateLead={handleCreateLead}
      />

      <SettingsModal
        isOpen={settingsOpen}
        initialTab={settingsInitialTab}
        initialToolId={settingsInitialToolId}
        organizationId={activeOrg?.id}
        authUser={authUser}
        settings={settings}
        exchangeRates={exchangeRates}
        refreshingRates={refreshingRates}
        onRefreshRates={() => {
          void handleRefreshRates();
        }}
        onClose={() => {
          setSettingsOpen(false);
          setSettingsInitialToolId(null);
        }}
        onNavigateView={setView}
        onUpdateSettings={(next, feedbackMessage) =>
          persistSettingsImmediately(next, feedbackMessage)
        }
        onChangeCurrencyRealtime={(nextCurrency) =>
          handleChangeCurrencyRealtime(nextCurrency)
        }
        onLogout={handleLogout}
        isSuperAdmin={isVerifiedSuperAdmin}
        detectedLocale={detectedLocale}
        effectivePermissions={isVerifiedSuperAdmin ? null : effectivePermissions}
      />

      <TelefoniaIntegradaDrawer
        isOpen={dialerOpen}
        onClose={() => setDialerOpen(false)}
        onRequestOpen={() => setDialerOpen(true)}
        leads={leads}
        storageScope={activeOrg?.id || authUser.id}
        callRequest={callRequest}
        onCallRequestHandled={() => setCallRequest(null)}
        onLogCallToCrm={async (leadId, result, callNote) => {
          const res = await handleLogContact(leadId, 'Chamada', result, callNote, null);
          return { ok: res.ok, error: res.error };
        }}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-4 bottom-20 z-50 rounded-lg border border-[#6a381f]/30 bg-[#6a381f] px-4 py-2.5 text-xs font-semibold text-[#ffffb3] shadow-lg md:bottom-6 dark:border-[#ffffb3]/30 dark:bg-[#ffffb3] dark:text-[#6a381f]"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
