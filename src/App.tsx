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
  fetchSupabaseLeads,
  fetchSupabaseSettings,
  insertSupabaseEvent,
  isSupabaseConfigured,
  subscribeToSupabaseCrm,
  supabase,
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

const STORAGE_LEADS_KEY = 'prospeccao_crm_leads_v1';
const STORAGE_SETTINGS_KEY = 'prospeccao_crm_settings_v1';
const STORAGE_SESSION_KEY = 'olhar_crm_session_v1';

function loadSession(): AuthUser | null {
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
  const [leads, setLeads] = useState<Lead[]>(loadLeads);
  const [settings, setSettings] = useState<CrmSettings>(loadSettings);
  const [view, setView] = useState<ViewMode>('funil');
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [newLeadOpen, setNewLeadOpen] = useState(false);
  const [newLeadStage, setNewLeadStage] = useState<Stage>('Novo lead');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [filters, setFilters] = useState<CrmFilters>({
    search: '',
    product: 'all',
    source: 'all',
    onlyUrgent: false,
  });

  // Sync Supabase auth session and initial remote data when configured
  useEffect(() => {
    if (!supabase || !isSupabaseConfigured) return;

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
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  // Load leads & settings from Supabase when authenticated and subscribe in real time
  useEffect(() => {
    if (!supabase || !isSupabaseConfigured || !authUser) return;
    let active = true;

    const syncRemote = async () => {
      const [remoteLeads, remoteSettings] = await Promise.all([
        fetchSupabaseLeads(authUser.id),
        fetchSupabaseSettings(authUser.id),
      ]);
      if (!active) return;
      if (remoteLeads !== null) {
        setLeads(remoteLeads);
      }
      if (remoteSettings) {
        setSettings((prev) => ({ ...prev, ...remoteSettings }));
      }
    };

    void syncRemote();
    const unsubscribe = subscribeToSupabaseCrm(authUser.id, () => {
      void syncRemote();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authUser]);

  // Persist leads locally only when Supabase is not configured
  useEffect(() => {
    if (isSupabaseConfigured && authUser) return;
    try {
      localStorage.setItem(STORAGE_LEADS_KEY, JSON.stringify(leads));
    } catch {
      // Ignore storage quota errors
    }
  }, [authUser, leads]);

  // Persist settings & apply dark class
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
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

  // Auto-clear toast notification
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const showToast = (msg: string) => setToast(msg);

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

  const handleCreateLead = (lead: Lead) => {
    setLeads((prev) => [lead, ...prev]);
    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, lead);
    }
    showToast(`Lead "${lead.name}" adicionado ao funil.`);
  };

  const handleUpdateLead = (updated: Lead) => {
    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(updated.id) ? updated : l)),
    );
    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, updated);
    }
  };

  const handleDeleteLead = (leadId: string) => {
    const target = leads.find((l) => String(l.id) === String(leadId));
    setLeads((prev) => prev.filter((l) => String(l.id) !== String(leadId)));
    setSelectedLeadId(null);
    if (authUser && isSupabaseConfigured) {
      void deleteSupabaseLead(authUser.id, leadId);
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
      void upsertSupabaseLead(authUser.id, movedLead);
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
      void upsertSupabaseLead(authUser.id, updatedLead);
      void insertSupabaseEvent(authUser.id, leadId, newEvent);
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
      void upsertSupabaseLead(authUser.id, updatedLead);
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
      updatedAt: now,
      events: [...targetLead.events, newEvent],
    };

    setLeads((prev) =>
      prev.map((l) => (String(l.id) === String(leadId) ? updatedLead : l)),
    );

    if (authUser && isSupabaseConfigured) {
      void upsertSupabaseLead(authUser.id, updatedLead);
      void insertSupabaseEvent(authUser.id, leadId, newEvent);
    }

    showToast('Nota do contacto salva no histórico.');
  };

  const handleAuthenticated = (user: AuthUser) => {
    setAuthUser(user);
    try {
      localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(user));
    } catch {
      // Ignore storage quota errors
    }
    if (user.name) {
      setSettings((prev) => ({ ...prev, sellerName: user.name }));
    }
  };

  const handleLogout = () => {
    setAuthUser(null);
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
                  void upsertSupabaseSettings(authUser.id, nextSettings);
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
        <CommunicationCenter authUser={authUser} leads={leads} />
      )}

      {view === 'ai' && (
        <AiWorkspace
          authUser={authUser}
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
        leads={leads}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={(next) => {
          setSettings(next);
          if (authUser && isSupabaseConfigured) {
            void upsertSupabaseSettings(authUser.id, next);
          }
          showToast('Definições guardadas.');
        }}
        onExportCsv={() => {
          exportLeadsToCsv(filteredLeads, settings);
          showToast('Ficheiro CSV exportado.');
        }}
        onImportLeads={(imported) => {
          setLeads(imported);
          if (authUser && isSupabaseConfigured) {
            for (const item of imported) {
              void upsertSupabaseLead(authUser.id, item);
            }
          }
          showToast(`${imported.length} lead(s) importado(s).`);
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
