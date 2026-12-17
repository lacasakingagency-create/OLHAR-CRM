import { useEffect, useMemo, useState } from 'react';
import { AgendaView } from './components/AgendaView';
import { AuthScreen } from './components/AuthScreen';
import { KanbanBoard } from './components/KanbanBoard';
import { LeadDrawer } from './components/LeadDrawer';
import { LeadsTableView } from './components/LeadsTableView';
import { NewLeadModal } from './components/NewLeadModal';
import { SettingsModal } from './components/SettingsModal';
import { TodayAgendaView } from './components/TodayAgendaView';
import { TodaySummary } from './components/TodaySummary';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { DEFAULT_SETTINGS, STAGES } from './data/initialData';
import { AiWorkspace } from './features/ai/components/AiWorkspace';
import { CrmAiMutation } from './features/ai/types/ai';
import { CommunicationCenter } from './features/communication/components/CommunicationCenter';
import {
  deleteSupabaseLead,
  ensureUserWorkspaceOrganization,
  fetchSupabaseLeads,
  fetchSupabaseSettings,
  insertSupabaseEvent,
  isRealOrganizationUuid,
  isSupabaseConfigured,
  subscribeToSupabaseCrm,
  supabase,
  upsertSupabaseActivity,
  upsertSupabaseAppointment,
  upsertSupabaseClient,
  upsertSupabaseLead,
  upsertSupabaseSettings,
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
  ExchangeRatesSnapshot,
  fetchLiveExchangeRates,
  loadCachedExchangeRates,
} from './utils/currencyConverter';

const STORAGE_LEADS_KEY = 'prospeccao_crm_leads_v1';
const STORAGE_SETTINGS_KEY = 'prospeccao_crm_settings_v1';
const STORAGE_SESSION_KEY = 'olhar_crm_session_v1';

function loadSession(): AuthUser | null {
  if (isSupabaseConfigured) {
    return null;
  }
  try {
    const raw = localStorage.getItem(STORAGE_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.id === 'string') return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

const LEGACY_DEMO_NAMES = new Set([
  'Colégio Johutaya',
  'Colégio Twapandula',
  'Clínica Vida',
  'Escola Horizonte',
  'Loja Mwangolé',
]);

function loadLeads(): Lead[] {
  if (isSupabaseConfigured) {
    return [];
  }
  try {
    const raw = localStorage.getItem(STORAGE_LEADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((item) => item && !LEGACY_DEMO_NAMES.has(String(item.name || '')))
          .map((item) => ({ ...item, id: String(item.id) }));
      }
    }
  } catch {
    // Fallback to empty array if storage is unreadable
  }
  return [];
}

function loadSettings(): CrmSettings {
  if (isSupabaseConfigured) {
    return DEFAULT_SETTINGS;
  }
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    }
  } catch {
    // Fallback to default settings
  }
  return DEFAULT_SETTINGS;
}

export default function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(loadSession);
  const [activeOrg, setActiveOrg] = useState<OrganizationSummary | null>(null);
  const [leads, setLeads] = useState<Lead[]>(loadLeads);
  const [settings, setSettings] = useState<CrmSettings>(loadSettings);
  const [view, setView] = useState<ViewMode>('funil');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [newLeadOpen, setNewLeadOpen] = useState(false);
  const [newLeadStage, setNewLeadStage] = useState<Stage>('Novo lead');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRatesSnapshot>(
    loadCachedExchangeRates,
  );
  const [refreshingRates, setRefreshingRates] = useState(false);

  const [filters, setFilters] = useState<CrmFilters>({
    search: '',
    product: 'all',
    source: 'all',
    onlyUrgent: false,
  });

  // Sync Supabase auth session and initial remote data when configured
  useEffect(() => {
    if (!supabase || !isSupabaseConfigured) return;

    try {
      localStorage.removeItem(STORAGE_SESSION_KEY);
      localStorage.removeItem(STORAGE_LEADS_KEY);
    } catch {
      // Ignore storage cleanup errors
    }

    supabase.auth.getSession().then(({ data }) => {
      const u = data.session?.user;
      if (u) {
        setAuthUser({
          id: u.id,
          name:
            (u.user_metadata?.full_name as string) ||
            (u.email ? u.email.split('@')[0] : 'Utilizador'),
          identifier: u.email || u.id,
          createdAt: Date.now(),
        });
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const u = session?.user;
      if (u) {
        setAuthUser({
          id: u.id,
          name:
            (u.user_metadata?.full_name as string) ||
            (u.email ? u.email.split('@')[0] : 'Utilizador'),
          identifier: u.email || u.id,
          createdAt: Date.now(),
        });
      } else {
        setAuthUser(null);
        setActiveOrg(null);
        setLeads([]);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  // Resolve organization + load leads & settings from Supabase when authenticated and subscribe in real time
  useEffect(() => {
    if (!supabase || !isSupabaseConfigured || !authUser) return;
    let active = true;
    let unsubscribe: () => void = () => {};

    const bootstrapAndSync = async () => {
      const workspace = await ensureUserWorkspaceOrganization(
        authUser.id,
        authUser.name,
        authUser.identifier,
      );
      if (!active) return;

      const resolvedOrg = workspace.activeOrganization;
      setActiveOrg(resolvedOrg);
      const resolvedOrgId = resolvedOrg?.id || null;

      const syncRemote = async () => {
        const [remoteLeads, remoteSettings] = await Promise.all([
          fetchSupabaseLeads(authUser.id, resolvedOrgId),
          fetchSupabaseSettings(authUser.id, resolvedOrgId),
        ]);
        if (!active) return;
        if (remoteLeads !== null) {
          setLeads(remoteLeads);
        }
        if (remoteSettings) {
          setSettings((prev) => ({ ...prev, ...remoteSettings }));
        }
      };

      await syncRemote();
      if (!active) return;
      unsubscribe = subscribeToSupabaseCrm(
        authUser.id,
        () => {
          void syncRemote();
        },
        resolvedOrgId,
      );
    };

    void bootstrapAndSync();

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authUser?.id]);

  // Persist leads locally only when Supabase is not configured
  useEffect(() => {
    if (isSupabaseConfigured) return;
    try {
      localStorage.setItem(STORAGE_LEADS_KEY, JSON.stringify(leads));
    } catch {
      // Ignore storage quota errors
    }
  }, [leads]);

  // Persist settings locally only when Supabase is not configured, and apply dark class
  useEffect(() => {
    if (!isSupabaseConfigured) {
      try {
        localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
      } catch {
        // Ignore storage quota errors
      }
    }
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
        else if (settingsOpen) setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedLeadId, newLeadOpen, settingsOpen]);

  // Fetch live exchange rates on mount and every 5 minutes
  useEffect(() => {
    let active = true;
    const loadFx = async () => {
      const live = await fetchLiveExchangeRates();
      if (active) setExchangeRates(live);
    };
    void loadFx();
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

  const persistSettingsImmediately = (
    next: CrmSettings,
    feedbackMessage?: string,
  ) => {
    setSettings(next);
    if (!isSupabaseConfigured) {
      try {
        localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    }
    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseSettings(authUser.id, next, activeOrg?.id).then((res) => {
        if (!res.ok && res.error) {
          showToast(`Erro ao guardar definições no Supabase: ${res.error}`);
        }
      });
    }
    if (feedbackMessage) {
      showToast(feedbackMessage);
    }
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

  const handleChangeCurrencyRealtime = async (nextCurrency: string) => {
    const prevCurrency = settings.currencySymbol;
    if (!nextCurrency || prevCurrency === nextCurrency) return;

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

    if (convertedLeads.length > 0) {
      setLeads(nextLeads);
      if (authUser && isSupabaseConfigured) {
        for (const item of convertedLeads) {
          void upsertSupabaseLead(authUser.id, item, activeOrg?.id);
        }
      }
    }

    const nextSettings: CrmSettings = {
      ...settings,
      currencySymbol: nextCurrency,
    };
    persistSettingsImmediately(
      nextSettings,
      `Moeda convertida para ${nextCurrency} em tempo real.`,
    );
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

  const filteredLeads = useMemo(() => {
    const now = Date.now();
    const q = filters.search.trim().toLowerCase();

    return leads.filter((lead) => {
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
  }, [leads, filters]);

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

  const syncLeadClientRecord = (lead: Lead) => {
    if (!authUser || !isSupabaseConfigured || !isRealOrganizationUuid(activeOrg?.id)) {
      return;
    }
    const clientId = lead.clientId || `cli-${lead.id}`;
    void upsertSupabaseClient({
      id: clientId,
      organizationId: activeOrg.id,
      createdByUserId: authUser.id,
      name: lead.name,
      primaryContactName: lead.contact || undefined,
      phone: lead.phone,
      email: lead.email,
      status: lead.stage === 'Ganho' ? 'active' : lead.stage === 'Perdido' ? 'inactive' : 'prospect',
      notes: lead.generalNotes,
      createdAt: lead.createdAt,
      updatedAt: lead.updatedAt,
    });
  };

  const handleCreateLead = (lead: Lead) => {
    const clientId = isRealOrganizationUuid(activeOrg?.id)
      ? lead.clientId || `cli-${lead.id}`
      : lead.clientId;
    const enrichedLead: Lead = {
      ...lead,
      organizationId: activeOrg?.id || lead.organizationId,
      clientId,
    };
    setLeads((prev) => [enrichedLead, ...prev]);
    if (authUser && isSupabaseConfigured) {
      syncLeadClientRecord(enrichedLead);
      void upsertSupabaseLead(authUser.id, enrichedLead, activeOrg?.id);
    }
    showToast(`Lead "${lead.name}" adicionado ao funil.`);
  };

  const handleUpdateLead = (updated: Lead) => {
    const enriched: Lead = {
      ...updated,
      organizationId: activeOrg?.id || updated.organizationId,
    };
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(enriched.id) ? enriched : l)),
    );
    if (authUser && isSupabaseConfigured) {
      syncLeadClientRecord(enriched);
      void upsertSupabaseLead(authUser.id, enriched, activeOrg?.id);
    }
  };

  const handleDeleteLead = (leadId: string) => {
    const target = leads.find((l) => String(l.id) === String(leadId));
    setLeads((prev) => prev.filter((l) => String(l.id) !== String(leadId)));
    setSelectedLeadId(null);
    if (authUser && isSupabaseConfigured) {
      void deleteSupabaseLead(authUser.id, leadId, activeOrg?.id);
    }
    if (target) {
      showToast(`Lead "${target.name}" eliminado.`);
    }
  };

  const handleMoveStage = (leadId: string, newStage: Stage) => {
    const now = Date.now();
    let movedLead: Lead | null = null;
    setLeads((prev) =>
      prev.map((l) => {
        if (String(l.id) === String(leadId) && l.stage !== newStage) {
          movedLead = { ...l, stage: newStage, updatedAt: now };
          return movedLead;
        }
        return l;
      }),
    );
    if (movedLead && authUser && isSupabaseConfigured) {
      syncLeadClientRecord(movedLead);
      void upsertSupabaseLead(authUser.id, movedLead, activeOrg?.id);
    }
  };

  const handleLogContact = (
    leadId: string,
    channel: Channel,
    result: ContactResult,
    note: string,
    appointmentTs: number | null,
    clientContact?: Omit<ClientContact, 'id' | 'createdAt'>,
  ) => {
    const now = Date.now();
    const targetLead = leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) return;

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
      organizationId: activeOrg?.id || targetLead.organizationId,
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

    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );

    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, updatedLead, activeOrg?.id);
      void insertSupabaseEvent(authUser.id, leadId, newEvent, activeOrg?.id);

      if (isRealOrganizationUuid(activeOrg?.id)) {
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
        void upsertSupabaseActivity({
          id: `act-${newEvent.id}`,
          organizationId: activeOrg.id,
          leadId: targetLead.id,
          clientId: targetLead.clientId,
          assignedUserId: authUser.id,
          type: actType,
          title: `${channel} · ${result} (${targetLead.name})`,
          description: note || undefined,
          status: 'completed',
          priority: 'medium',
          completedAt: now,
          createdAt: now,
          updatedAt: now,
        });

        if (result === 'Marcou' && appointmentTs !== null) {
          void upsertSupabaseAppointment({
            id: `appt-${newEvent.id}`,
            organizationId: activeOrg.id,
            leadId: targetLead.id,
            clientId: targetLead.clientId,
            organizerUserId: authUser.id,
            title: `Compromisso com ${targetLead.name}`,
            description: note || undefined,
            channel,
            startsAt: appointmentTs,
            status: 'scheduled',
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }

    showToast(`Contacto registado e salvo (${channel}: ${result}).`);
  };

  const handleSaveClientContact = (
    leadId: string,
    clientContact: Omit<ClientContact, 'id' | 'createdAt'>,
  ) => {
    const now = Date.now();
    const targetLead = leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) return;

    const created: ClientContact = {
      ...clientContact,
      id: `cc-${now}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now,
    };

    const updatedLead: Lead = {
      ...targetLead,
      organizationId: activeOrg?.id || targetLead.organizationId,
      contact: targetLead.contact || created.name,
      phone: targetLead.phone || created.phone,
      email: targetLead.email || created.email,
      contacts: [...(targetLead.contacts || []), created],
      updatedAt: now,
    };

    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );

    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, updatedLead, activeOrg?.id);
    }

    showToast(`Contacto "${created.name}" salvo em ${targetLead.name}.`);
  };

  const handleSaveContactNote = (leadId: string, note: string) => {
    const now = Date.now();
    const targetLead = leads.find((l) => String(l.id) === String(leadId));
    if (!targetLead) return;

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
      organizationId: activeOrg?.id || targetLead.organizationId,
      updatedAt: now,
      events: [...targetLead.events, newEvent],
    };

    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );

    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, updatedLead, activeOrg?.id);
      void insertSupabaseEvent(authUser.id, leadId, newEvent, activeOrg?.id);
      if (isRealOrganizationUuid(activeOrg?.id)) {
        void upsertSupabaseActivity({
          id: `act-${newEvent.id}`,
          organizationId: activeOrg.id,
          leadId: targetLead.id,
          clientId: targetLead.clientId,
          assignedUserId: authUser.id,
          type: 'note',
          title: `Nota em ${targetLead.name}`,
          description: note,
          status: 'completed',
          priority: 'low',
          completedAt: now,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    showToast('Nota do contacto salva no histórico.');
  };

  const handleAuthenticated = (user: AuthUser) => {
    setAuthUser(user);
    if (!isSupabaseConfigured) {
      try {
        localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(user));
      } catch {
        // Ignore storage quota errors
      }
    }
    if (user.name) {
      setSettings((prev) => ({ ...prev, sellerName: user.name }));
    }
  };

  const handleLogout = () => {
    setAuthUser(null);
    setActiveOrg(null);
    setLeads([]);
    setSelectedLeadId(null);
    if (supabase && isSupabaseConfigured) {
      void supabase.auth.signOut();
    }
    try {
      localStorage.removeItem(STORAGE_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const handleOpenNewLead = (stage: Stage = 'Novo lead') => {
    setNewLeadStage(stage);
    setNewLeadOpen(true);
  };

  const handleApplyCrmMutations = (mutations: CrmAiMutation[]) => {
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
        handleCreateLead(created);
      } else if (mut.type === 'log_event') {
        const target =
          leads.find((l) => String(l.id) === String(mut.leadId)) ||
          leads.find((l) => l.name.toLowerCase() === mut.leadName.toLowerCase());
        if (target) {
          const ch: Channel = validChannels.includes(mut.channel as Channel)
            ? (mut.channel as Channel)
            : 'Nota';
          const res: ContactResult = validResults.includes(mut.result as ContactResult)
            ? (mut.result as ContactResult)
            : 'Nota guardada';
          if (ch === 'Nota' && res === 'Nota guardada') {
            handleSaveContactNote(target.id, mut.note);
          } else {
            handleLogContact(target.id, ch, res, mut.note, mut.appointmentTs ?? null);
          }
        }
      } else if (mut.type === 'add_contact') {
        const target =
          leads.find((l) => String(l.id) === String(mut.leadId)) ||
          leads.find((l) => l.name.toLowerCase() === mut.leadName.toLowerCase());
        if (target) {
          const ch: Channel = validChannels.includes(mut.preferredChannel as Channel)
            ? (mut.preferredChannel as Channel)
            : 'WhatsApp';
          handleSaveClientContact(target.id, {
            name: mut.contactName,
            phone: mut.phone,
            email: mut.email,
            role: mut.role,
            preferredChannel: ch,
          });
        }
      }
    }
  };

  if (!authUser) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-dvh bg-[#f4f49e] text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <TopBar
        view={view}
        onChangeView={setView}
        onOpenNewLead={() => handleOpenNewLead('Novo lead')}
        onOpenSettings={() => setSettingsOpen(true)}
        onLogout={handleLogout}
        authUser={authUser}
        urgentCount={urgentCount}
        agendaCount={agendaCount}
      />

      {view !== 'ai' && view !== 'comunicacao' && (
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
            onToggleTheme={() =>
              setSettings((prev) => {
                const nextSettings: CrmSettings = {
                  ...prev,
                  theme: prev.theme === 'dark' ? 'light' : 'dark',
                };
                if (authUser && isSupabaseConfigured) {
                  void upsertSupabaseSettings(authUser.id, nextSettings, activeOrg?.id);
                }
                return nextSettings;
              })
            }
            onExportCsv={() => {
              exportLeadsToCsv(filteredLeads, settings);
              showToast('Ficheiro CSV exportado.');
            }}
            totalMatching={filteredLeads.length}
            totalLeads={leads.length}
            settings={settings}
          />
        </>
      )}

      {view === 'funil' && (
        <KanbanBoard
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onMoveStage={handleMoveStage}
          onOpenNewLeadWithStage={handleOpenNewLead}
        />
      )}

      {view === 'hoje' && (
        <TodayAgendaView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onOpenNewLead={() => handleOpenNewLead('Novo lead')}
        />
      )}

      {view === 'agenda' && (
        <AgendaView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onUpdateLead={handleUpdateLead}
        />
      )}

      {view === 'lista' && (
        <LeadsTableView
          leads={filteredLeads}
          settings={settings}
          onSelectLead={setSelectedLeadId}
          onOpenNewLead={() => handleOpenNewLead('Novo lead')}
        />
      )}

      {view === 'comunicacao' && (
        <CommunicationCenter
          authUser={authUser}
          organizationId={activeOrg?.id}
          leads={leads}
        />
      )}

      {view === 'ai' && (
        <AiWorkspace
          authUser={authUser}
          organizationId={activeOrg?.id}
          leads={leads}
          settings={settings}
          activeView={view}
          isSupabaseClientConfigured={isSupabaseConfigured}
          onApplyCrmMutations={handleApplyCrmMutations}
        />
      )}

      <LeadDrawer
        lead={selectedLead}
        settings={settings}
        onClose={() => setSelectedLeadId(null)}
        onUpdateLead={handleUpdateLead}
        onDeleteLead={handleDeleteLead}
        onLogContact={handleLogContact}
        onSaveContactNote={handleSaveContactNote}
        onSaveClientContact={handleSaveClientContact}
      />

      <NewLeadModal
        isOpen={newLeadOpen}
        defaultStage={newLeadStage}
        settings={settings}
        onClose={() => setNewLeadOpen(false)}
        onCreateLead={handleCreateLead}
      />

      <SettingsModal
        isOpen={settingsOpen}
        authUser={authUser}
        settings={settings}
        exchangeRates={exchangeRates}
        refreshingRates={refreshingRates}
        onRefreshRates={() => {
          void handleRefreshRates();
        }}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={(next, feedbackMessage) => {
          persistSettingsImmediately(next, feedbackMessage);
        }}
        onChangeCurrencyRealtime={(nextCurrency) => {
          void handleChangeCurrencyRealtime(nextCurrency);
        }}
        onLogout={handleLogout}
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
