import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Bot,
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  Send,
  Shield,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { STAGES } from '../../../data/initialData';
import {
  isRealOrganizationUuid,
  useRealtimeAgents,
  useRealtimeConversations,
  useRealtimeMessages,
} from '../../../lib/supabase';
import { AuthUser, CrmSettings, Lead, ViewMode } from '../../../types/crm';
import {
  formatFullDateTimePt,
  getActionTiming,
  getConsecutiveFails,
  getEndOfToday,
  getIdleDays,
  isTerminalStage,
  sortEventsDesc,
} from '../../../utils/crmHelpers';
import {
  AiContextResponse,
  fetchAiAgents,
  fetchAiAuditLogs,
  fetchAiContext,
  fetchAiConversations,
  getAgentDisplayLabel,
  sendAiChatMessage,
  speakAiTextServer,
  syncAiPlatformSnapshot,
  transcribeAiAudio,
} from '../services/aiClient';
import {
  AgentId,
  AgentWithRuntime,
  AiAuditLog,
  AiConversation,
  AiLanguage,
  AiMessage,
  ChatAttachment,
  CrmAiMutation,
  ExecutionMode,
  InputChannel,
  LivePlatformAgendaEntry,
  LivePlatformSnapshot,
  ProviderOrigin,
} from '../types/ai';
import {
  formatFileSize,
  MAX_CHAT_ATTACHMENTS,
  processChatFile,
} from '../utils/attachments';
import {
  AI_LANGUAGE_OPTIONS,
  blobToBase64,
  getSpeechRecognitionConstructor,
  isMediaRecorderSupported,
  isSpeechSynthesisSupported,
  mapSpeechErrorToPortuguese,
  SpeechRecognitionLike,
  speakTextBrowser,
} from '../utils/voiceEngine';
import { AgentCardsPanel } from './AgentCardsPanel';
import { VoiceModePanel } from './VoiceModePanel';

type WorkspaceTab = 'chat' | 'agents' | 'audit';

interface AiWorkspaceProps {
  authUser: AuthUser;
  organizationId?: string;
  leads: Lead[];
  settings: CrmSettings;
  activeView: ViewMode;
  isSupabaseClientConfigured: boolean;
  onApplyCrmMutations?: (mutations: CrmAiMutation[]) => void;
  embeddedInBrain?: boolean;
  controlledTab?: WorkspaceTab;
  newChatNonce?: number;
  prefillPrompt?: { id: number; text: string; agentId?: AgentId } | null;
  onActiveAgentChange?: (
    agent: { id: AgentId; name: string; specialty: string } | null,
  ) => void;
  onTabChange?: (next: WorkspaceTab) => void;
}

const DEFAULT_DB_TABLES = [
  'profiles',
  'organizations',
  'organization_members',
  'clients',
  'client_contacts',
  'leads',
  'lead_events',
  'activities',
  'appointments',
  'crm_settings',
  'ai_agents',
  'ai_agent_assignments',
  'ai_conversations',
  'ai_messages',
  'ai_agent_runs',
  'ai_execution_policies',
  'ai_audit_logs',
];

export function AiWorkspace({
  authUser,
  organizationId: propOrganizationId,
  leads,
  settings,
  activeView,
  isSupabaseClientConfigured,
  onApplyCrmMutations,
  embeddedInBrain = false,
  controlledTab,
  newChatNonce,
  prefillPrompt,
  onActiveAgentChange,
  onTabChange,
}: AiWorkspaceProps) {
  const organizationId =
    propOrganizationId ||
    authUser.activeOrganizationId ||
    (isSupabaseClientConfigured ? '' : `user-${authUser.id}`);
  const userId = authUser.id;

  const [internalTab, setInternalTab] = useState<WorkspaceTab>(controlledTab || 'chat');
  const tab = controlledTab ?? internalTab;
  const setTab = (next: WorkspaceTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [agents, setAgents] = useState<AgentWithRuntime[]>([]);
  const [providerOrigin, setProviderOrigin] = useState<
    ProviderOrigin | 'unavailable'
  >('gemini');
  const [contextData, setContextData] = useState<AiContextResponse | null>(null);

  const [activeAgentId, setActiveAgentId] =
    useState<AgentId>('olhar-orchestrator');
  const [mode, setMode] = useState<ExecutionMode>('manual');
  const [selectedLeadId, setSelectedLeadId] = useState<string>('');

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<
    string | undefined
  >(undefined);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [optimisticUserMessage, setOptimisticUserMessage] = useState<{
    text: string;
    attachments: ChatAttachment[];
  } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AiAuditLog[]>([]);

  const [inputText, setInputText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    name: string;
  } | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Estado de Voz e Idioma (ditado no composer, leitura em voz alta e Modo Voz ao vivo)
  const [selectedLanguage, setSelectedLanguage] = useState<AiLanguage>('pt-PT');
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const dictationRecRef = useRef<SpeechRecognitionLike | null>(null);
  const dictationMediaRef = useRef<MediaRecorder | null>(null);
  const dictationChunksRef = useRef<Blob[]>([]);
  const stopTtsRef = useRef<(() => void) | null>(null);
  const serverAudioRef = useRef<HTMLAudioElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const platformSnapshot: LivePlatformSnapshot = useMemo(() => {
    const now = Date.now();
    const endDay = getEndOfToday(now);

    const byStage: Record<string, { count: number; value: number }> = {};
    for (const s of STAGES) {
      byStage[s] = { count: 0, value: 0 };
    }

    let activePipelineValue = 0;
    let wonValue = 0;
    let overdueCount = 0;
    let dueTodayCount = 0;
    let firstTouchCount = 0;
    let stalledCount = 0;
    let upcomingCount = 0;
    const urgentLeadNames: string[] = [];
    const agendaEntries: LivePlatformAgendaEntry[] = [];

    for (const lead of leads) {
      const val = lead.estimatedValue || 0;
      if (!byStage[lead.stage]) {
        byStage[lead.stage] = { count: 0, value: 0 };
      }
      byStage[lead.stage].count += 1;
      byStage[lead.stage].value += val;

      if (!isTerminalStage(lead.stage)) {
        activePipelineValue += val;

        let isUrgent = false;
        const timing = getActionTiming(lead.next, now);
        if (timing === 'overdue') {
          overdueCount += 1;
          isUrgent = true;
        } else if (timing === 'today') {
          dueTodayCount += 1;
          isUrgent = true;
        } else if (timing === 'upcoming') {
          upcomingCount += 1;
        }

        if (lead.events.length === 0) {
          firstTouchCount += 1;
          isUrgent = true;
        }

        const idle = getIdleDays(lead, now);
        const fails = getConsecutiveFails(lead);
        if ((idle !== null && idle >= 5) || fails >= 3) {
          stalledCount += 1;
          isUrgent = true;
        }

        if (isUrgent) {
          urgentLeadNames.push(lead.name);
        }
      } else if (lead.stage === 'Ganho') {
        wonValue += val;
      }

      const spokenNotes = sortEventsDesc(lead.events)
        .filter((ev) => ev.note && ev.note.trim().length > 0)
        .map(
          (ev) =>
            `[${formatFullDateTimePt(ev.t)} · ${ev.type}] ${ev.note.trim()}`,
        );

      if (lead.next) {
        const timing = getActionTiming(lead.next, now) || 'upcoming';
        const status =
          isTerminalStage(lead.stage) && lead.next.t < now ? 'past' : timing;
        agendaEntries.push({
          leadId: lead.id,
          leadName: lead.name,
          title: lead.next.label,
          timestamp: lead.next.t,
          dateTimeFormatted: formatFullDateTimePt(lead.next.t),
          status,
          whatWasSpoken: spokenNotes,
          whatWillBeTreated:
            lead.next.topic?.trim() ||
            lead.generalNotes?.trim() ||
            lead.next.label,
        });
      }

      for (const ev of lead.events) {
        if (
          ev.appt &&
          (!lead.next || Math.abs(ev.appt - lead.next.t) > 60000)
        ) {
          const isPast = ev.appt < now;
          agendaEntries.push({
            leadId: lead.id,
            leadName: lead.name,
            title: `${ev.type} · Marcação`,
            timestamp: ev.appt,
            dateTimeFormatted: formatFullDateTimePt(ev.appt),
            status: isPast
              ? 'past'
              : getActionTiming({ t: ev.appt, label: '' }, now) || 'upcoming',
            whatWasSpoken: spokenNotes,
            whatWillBeTreated:
              ev.note?.trim() ||
              lead.generalNotes?.trim() ||
              'Atendimento agendado',
          });
        }
      }
    }

    agendaEntries.sort((a, b) => a.timestamp - b.timestamp);

    const supabaseServerConfigured = Boolean(
      contextData?.supabaseServerConfigured,
    );
    const useSupabase = isSupabaseClientConfigured || supabaseServerConfigured;
    const tables =
      contextData?.supabaseReadyTables &&
      contextData.supabaseReadyTables.length > 0
        ? contextData.supabaseReadyTables
        : DEFAULT_DB_TABLES;

    return {
      syncedAt: now,
      user: {
        id: authUser.id,
        name: authUser.name,
        identifier: authUser.identifier,
      },
      activeSection: activeView,
      database: {
        supabaseClientConfigured: isSupabaseClientConfigured,
        supabaseServerConfigured,
        storageMode: useSupabase
          ? 'supabase-postgres'
          : 'local-browser-and-server',
        tables,
      },
      crmSettings: {
        sellerName: settings.sellerName,
        currencySymbol: settings.currencySymbol,
        products: settings.products,
        sources: settings.sources,
        theme: settings.theme,
        whatsappTemplate: settings.whatsappTemplate,
      },
      funilSummary: {
        totalLeads: leads.length,
        activePipelineValue,
        wonValue,
        byStage,
      },
      hojeSummary: {
        overdueCount,
        dueTodayCount,
        firstTouchCount,
        stalledCount,
        upcomingCount,
        urgentLeadNames,
      },
      agendaEntries,
      leads: leads.map((l) => ({
        id: l.id,
        organizationId,
        name: l.name,
        contact: l.contact,
        phone: l.phone,
        email: l.email,
        contacts: (l.contacts || []).map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          email: c.email,
          role: c.role,
          preferredChannel: c.preferredChannel,
        })),
        product: l.product,
        stage: l.stage,
        source: l.source,
        estimatedValue: l.estimatedValue,
        generalNotes: l.generalNotes,
        nextActionLabel: l.next?.label,
        nextActionTopic: l.next?.topic,
        nextActionAt: l.next?.t ?? null,
        events: l.events.map((ev) => ({
          id: ev.id,
          t: ev.t,
          type: ev.type,
          res: ev.res,
          note: ev.note,
          appt: ev.appt,
        })),
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      })),
    };
  }, [
    activeView,
    authUser.id,
    authUser.identifier,
    authUser.name,
    contextData?.supabaseReadyTables,
    contextData?.supabaseServerConfigured,
    isSupabaseClientConfigured,
    leads,
    organizationId,
    settings,
  ]);

  const platformSnapshotRef = useRef<LivePlatformSnapshot>(platformSnapshot);
  useEffect(() => {
    platformSnapshotRef.current = platformSnapshot;
  }, [platformSnapshot]);

  // Sincronização em tempo real do estado completo da plataforma para o servidor Abizmar AI
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void syncAiPlatformSnapshot({
        organizationId,
        userId,
        platformSnapshot,
      }).catch(() => undefined);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [organizationId, platformSnapshot, userId]);

  const loadWorkspaceData = useCallback(
    async (orgId: string, uid: string, convId?: string) => {
      setErrorMsg(null);
      try {
        const [agentsRes, ctxRes, convRes, auditRes] = await Promise.all([
          fetchAiAgents(),
          fetchAiContext(orgId, uid),
          fetchAiConversations({
            organizationId: orgId,
            userId: uid,
            conversationId: convId,
          }),
          fetchAiAuditLogs({ organizationId: orgId, userId: uid }),
        ]);

        setAgents(agentsRes.agents);
        setProviderOrigin(agentsRes.providerOrigin);
        setContextData(ctxRes);
        setConversations(convRes.conversations);
        setMessages(convRes.messages);
        setAuditLogs(auditRes.logs);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Falha ao carregar o workspace Abizmar AI.',
        );
      } finally {
        setLoadingInit(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadWorkspaceData(organizationId, userId, activeConversationId);
  }, [organizationId, userId, activeConversationId, loadWorkspaceData]);

  const realtimeEnabled =
    isSupabaseClientConfigured && isRealOrganizationUuid(organizationId);

  useRealtimeAgents({
    organizationId,
    enabled: realtimeEnabled,
    onSync: () => loadWorkspaceData(organizationId, userId, activeConversationId),
  });

  useRealtimeConversations({
    organizationId,
    enabled: realtimeEnabled,
    onSync: () => loadWorkspaceData(organizationId, userId, activeConversationId),
  });

  useRealtimeMessages({
    organizationId,
    conversationId: activeConversationId,
    enabled: realtimeEnabled,
    onSync: () => loadWorkspaceData(organizationId, userId, activeConversationId),
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, optimisticUserMessage, sending]);

  const handleNewConversation = (agentOverride?: AgentId) => {
    if (agentOverride) setActiveAgentId(agentOverride);
    setActiveConversationId(undefined);
    setMessages([]);
    setOptimisticUserMessage(null);
    setPendingAttachments([]);
    setAttachMenuOpen(false);
    setErrorMsg(null);
    setTab('chat');
  };

  useEffect(() => {
    if (!attachMenuOpen && !lightboxImage) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (
        attachMenuOpen &&
        attachMenuRef.current &&
        !attachMenuRef.current.contains(ev.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setAttachMenuOpen(false);
        setLightboxImage(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [attachMenuOpen, lightboxImage]);

  const handleAddFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      setAttachMenuOpen(false);
      setErrorMsg(null);

      const remainingSlots = MAX_CHAT_ATTACHMENTS - pendingAttachments.length;
      if (remainingSlots <= 0) {
        setErrorMsg(
          `Limite máximo atingido: até ${MAX_CHAT_ATTACHMENTS} anexos por mensagem.`,
        );
        return;
      }

      const slice = files.slice(0, remainingSlots);
      if (files.length > remainingSlots) {
        setErrorMsg(
          `Apenas os primeiros ${remainingSlots} ficheiro(s) foram adicionados (limite de ${MAX_CHAT_ATTACHMENTS} por mensagem).`,
        );
      }

      const added: ChatAttachment[] = [];
      for (const file of slice) {
        try {
          const processed = await processChatFile(file);
          added.push(processed);
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : `Não foi possível anexar "${file.name}".`,
          );
        }
      }

      if (added.length > 0) {
        setPendingAttachments((prev) =>
          [...prev, ...added].slice(0, MAX_CHAT_ATTACHMENTS),
        );
      }
    },
    [pendingAttachments.length],
  );

  const handleRemoveAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((item) => item.id !== id));
  };

  const handleAbort = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setSending(false);
      setOptimisticUserMessage(null);
      setErrorMsg('Execução interrompida pelo utilizador.');
    }
  };

  const stopDictation = useCallback(() => {
    if (dictationRecRef.current) {
      try {
        dictationRecRef.current.onresult = null;
        dictationRecRef.current.onend = null;
        dictationRecRef.current.onerror = null;
        dictationRecRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      dictationRecRef.current = null;
    }
    if (
      dictationMediaRef.current &&
      dictationMediaRef.current.state !== 'inactive'
    ) {
      try {
        dictationMediaRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setDictating(false);
  }, []);

  const stopAnyAudioPlayback = useCallback(() => {
    if (stopTtsRef.current) {
      stopTtsRef.current();
      stopTtsRef.current = null;
    }
    if (serverAudioRef.current) {
      serverAudioRef.current.pause();
      serverAudioRef.current.src = '';
      serverAudioRef.current = null;
    }
    setSpeakingMessageId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopDictation();
      stopAnyAudioPlayback();
    };
  }, [stopAnyAudioPlayback, stopDictation]);

  const handleToggleSpeakMessage = async (msg: AiMessage) => {
    if (speakingMessageId === msg.id) {
      stopAnyAudioPlayback();
      return;
    }
    stopAnyAudioPlayback();
    setSpeakingMessageId(msg.id);

    if (providerOrigin === 'openai' || providerOrigin === 'gemini') {
      try {
        const tts = await speakAiTextServer({
          organizationId,
          userId,
          text: msg.content,
          voice: 'nova',
          language: selectedLanguage,
        });
        const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
        serverAudioRef.current = audio;
        audio.onended = () => setSpeakingMessageId(null);
        audio.onerror = () => {
          stopTtsRef.current = speakTextBrowser(msg.content, {
            lang: selectedLanguage,
            onEnd: () => setSpeakingMessageId(null),
            onError: (err) => {
              setErrorMsg(err);
              setSpeakingMessageId(null);
            },
          });
        };
        await audio.play();
        return;
      } catch {
        // Fallback para Web Speech Synthesis do browser
      }
    }

    stopTtsRef.current = speakTextBrowser(msg.content, {
      lang: selectedLanguage,
      onEnd: () => setSpeakingMessageId(null),
      onError: (err) => {
        setErrorMsg(err);
        setSpeakingMessageId(null);
      },
    });
  };

  const handleToggleDictation = async () => {
    if (dictating) {
      stopDictation();
      return;
    }
    setErrorMsg(null);
    stopAnyAudioPlayback();

    const Ctor = getSpeechRecognitionConstructor();
    if (Ctor) {
      const baseText = inputText.trim();
      const rec = new Ctor();
      rec.lang = selectedLanguage;
      rec.continuous = true;
      rec.interimResults = true;
      let finalPart = '';

      rec.onstart = () => setDictating(true);
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const piece = ev.results[i][0]?.transcript || '';
          if (ev.results[i].isFinal) {
            finalPart = `${finalPart} ${piece}`.trim();
          } else {
            interim = `${interim} ${piece}`.trim();
          }
        }
        const spoken = `${finalPart} ${interim}`.trim();
        setInputText(baseText ? `${baseText} ${spoken}`.trim() : spoken);
      };
      rec.onerror = (ev) => {
        const mapped = mapSpeechErrorToPortuguese(ev.error);
        if (mapped) setErrorMsg(mapped);
        setDictating(false);
      };
      rec.onend = () => {
        setDictating(false);
      };
      dictationRecRef.current = rec;
      try {
        rec.start();
      } catch {
        setErrorMsg('Não foi possível iniciar o ditado por voz.');
        setDictating(false);
      }
      return;
    }

    // Fallback para gravação + transcrição inteligente no servidor
    if (!isMediaRecorderSupported()) {
      setErrorMsg(
        'O seu browser não suporta reconhecimento de voz nem gravação de microfone.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      dictationChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) dictationChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setDictating(false);
        const blob = new Blob(dictationChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 300) return;
        try {
          const audioBase64 = await blobToBase64(blob);
          const whisperLang =
            AI_LANGUAGE_OPTIONS.find((o) => o.id === selectedLanguage)
              ?.whisperLang || 'pt';
          const transcribed = await transcribeAiAudio({
            organizationId,
            userId,
            audioBase64,
            mimeType: blob.type || 'audio/webm',
            language: whisperLang,
          });
          if (transcribed.text) {
            setInputText((prev) =>
              prev.trim()
                ? `${prev.trim()} ${transcribed.text}`
                : transcribed.text,
            );
          }
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Transcrição no servidor indisponível neste browser.',
          );
        }
      };

      dictationMediaRef.current = recorder;
      recorder.start();
      setDictating(true);
    } catch {
      setErrorMsg(
        'Permissão do microfone recusada ou microfone indisponível.',
      );
      setDictating(false);
    }
  };

  const dispatchMessage = async (
    trimmed: string,
    inputChannel: InputChannel,
    signal: AbortSignal,
    attachments: ChatAttachment[] = [],
  ) => {
    const idempotencyKey = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const response = await sendAiChatMessage(
      {
        organizationId,
        userId,
        conversationId: activeConversationId,
        agentId: activeAgentId,
        mode,
        message: trimmed,
        leadId: selectedLeadId || null,
        idempotencyKey,
        inputChannel,
        language: selectedLanguage,
        attachments: attachments.length > 0 ? attachments : undefined,
        platformSnapshot: platformSnapshotRef.current,
      },
      signal,
    );

    setActiveConversationId(response.conversation.id);
    if (response.crmMutations && response.crmMutations.length > 0 && onApplyCrmMutations) {
      onApplyCrmMutations(response.crmMutations);
    }
    await loadWorkspaceData(organizationId, userId, response.conversation.id);
    return response;
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    const currentAttachments = pendingAttachments;
    if ((!trimmed && currentAttachments.length === 0) || sending) return;

    if (dictating) stopDictation();
    setAttachMenuOpen(false);
    setErrorMsg(null);
    setSending(true);
    setOptimisticUserMessage({
      text: trimmed || 'Analise os anexos enviados.',
      attachments: currentAttachments,
    });
    setInputText('');
    setPendingAttachments([]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await dispatchMessage(
        trimmed,
        'text',
        controller.signal,
        currentAttachments,
      );
      setOptimisticUserMessage(null);
      if (autoSpeakReplies) {
        void handleToggleSpeakMessage(response.assistantMessage);
      }
    } catch (err) {
      setOptimisticUserMessage(null);
      setInputText(trimmed);
      setPendingAttachments(currentAttachments);
      if ((err as { name?: string })?.name === 'AbortError') {
        setErrorMsg('Pedido cancelado antes da conclusão.');
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Erro ao processar mensagem no Abizmar AI.',
        );
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  };

  useEffect(() => {
    if (controlledTab) {
      setInternalTab(controlledTab);
    }
  }, [controlledTab]);

  useEffect(() => {
    if (newChatNonce && newChatNonce > 0) {
      setActiveConversationId(undefined);
      setMessages([]);
      setOptimisticUserMessage(null);
      setPendingAttachments([]);
      setTab('chat');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newChatNonce]);

  useEffect(() => {
    if (prefillPrompt && prefillPrompt.text) {
      if (prefillPrompt.agentId) {
        setActiveAgentId(prefillPrompt.agentId);
      }
      setInputText(prefillPrompt.text);
      setTab('chat');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillPrompt?.id]);

  const activeAgent = agents.find((a) => a.id === activeAgentId);
  const activeOrg = contextData?.activeContext;
  const supabaseActive =
    isSupabaseClientConfigured || Boolean(contextData?.supabaseServerConfigured);

  useEffect(() => {
    if (!onActiveAgentChange) return;
    if (activeAgent) {
      onActiveAgentChange({
        id: activeAgent.id,
        name: activeAgent.name,
        specialty: activeAgent.specialty,
      });
    } else {
      onActiveAgentChange(null);
    }
  }, [activeAgent, onActiveAgentChange]);

  const WrapperTag = embeddedInBrain ? 'div' : 'main';

  return (
    <WrapperTag
      aria-label="Workspace Abizmar AI"
      className={
        embeddedInBrain
          ? 'w-full'
          : 'mx-auto max-w-[1440px] px-4 pt-4 pb-24 sm:px-6 md:pb-10'
      }
    >
      {/* Cabeçalho Abizmar AI — oculto quando incubado no ABIZMAR BRAIN */}
      {!embeddedInBrain && (
        <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 sm:p-5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          <div className="flex items-center justify-center">
            <div
              role="tablist"
              aria-label="Secções do Abizmar AI"
              className="flex flex-wrap items-center justify-center gap-2 rounded-xl bg-[#f4f49e] p-1.5 dark:bg-[#1a0e08]"
            >
              {(
                [
                  { id: 'chat', label: 'Conversação' },
                  { id: 'agents', label: `9 Agentes (${agents.length})` },
                  { id: 'audit', label: `Auditoria (${auditLogs.length})` },
                ] as { id: WorkspaceTab; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`min-h-[48px] shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-7 py-2.5 text-sm font-bold tabular-nums transition-colors sm:text-base ${
                    tab === item.id
                      ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                      : 'text-[#6a381f]/80 hover:bg-[#ffffb3]/60 hover:text-[#6a381f] dark:text-[#ffffb3]/80 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 flex items-center gap-2 rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loadingInit ? (
        <div className="mt-4 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-8 text-center text-sm text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]/75">
          A inicializar os nove agentes Abizmar AI em tempo real...
        </div>
      ) : tab === 'agents' ? (
        <section aria-label="Painel dos nove agentes" className="mt-4">
          <AgentCardsPanel
            agents={agents}
            activeAgentId={activeAgentId}
            onStartConversation={(agentId) => handleNewConversation(agentId)}
          />
        </section>
      ) : tab === 'audit' ? (
        <section
          aria-label="Auditoria e estrutura da base de dados"
          className="mt-4 space-y-4"
        >
          <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <div className="flex items-center gap-2">
              <Shield
                className="h-4 w-4 text-[#6a381f] dark:text-[#ffffb3]"
                aria-hidden="true"
              />
              <h2 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                Registo de auditoria ({activeOrg?.organizationName || authUser.name})
              </h2>
            </div>
            {auditLogs.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                Sem registos de execução ainda. Envie uma mensagem para gerar auditoria.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#6a381f]/20 text-[#6a381f]/75 dark:border-[#ffffb3]/20 dark:text-[#ffffb3]/75">
                      <th className="py-2 pr-3">Hora</th>
                      <th className="py-2 pr-3">Papel</th>
                      <th className="py-2 pr-3">Agente</th>
                      <th className="py-2 pr-3">Decisão</th>
                      <th className="py-2">Detalhes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#6a381f]/15 dark:divide-[#ffffb3]/15">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 font-mono-num whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleTimeString('pt-PT')}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap">
                          {log.actorRole}
                        </td>
                        <td className="py-2 pr-3 whitespace-nowrap font-medium">
                          {getAgentDisplayLabel(agents, log.agentId)}
                        </td>
                        <td
                          className={`py-2 pr-3 font-semibold whitespace-nowrap ${
                            log.decision === 'allowed'
                              ? 'text-[#15803D] dark:text-[#4CC38A]'
                              : 'text-[#C2410C] dark:text-[#FB923C]'
                          }`}
                        >
                          {log.decision}
                        </td>
                        <td className="py-2 text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                          {log.reason || log.action}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {contextData && (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                  Estrutura da Base de Dados ({supabaseActive ? 'Supabase PostgreSQL Ativo' : 'Schema SQL Preparado'})
                </h3>
                <p className="mt-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                  Tabelas conhecidas pelo Abizmar AI para consulta e rastreio de CRM, contactos, agenda e agentes:
                </p>
                <p className="mt-2 font-mono-num text-xs leading-relaxed text-[#6a381f] dark:text-[#ffffb3]">
                  {contextData.supabaseReadyTables.join(' · ')}
                </p>
              </div>
              <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
                <h3 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                  Fluxos de Orquestração e Automação
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs text-[#6a381f]/85 dark:text-[#ffffb3]/85">
                  {contextData.inngestSpecs.map((spec) => (
                    <li key={spec.id}>
                      <span className="font-mono-num font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                        {spec.eventName}
                      </span>{' '}
                      · {spec.description}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>
      ) : (
        /* Área principal de Conversação */
        <div className="mt-4 grid gap-4 lg:grid-cols-[280px_1fr]">
          {/* Histórico de conversas */}
          <aside className="flex flex-col rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <button
              type="button"
              onClick={() => handleNewConversation()}
              className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#6a381f] px-3 text-xs font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
              <span>Nova conversa</span>
            </button>

            <h2 className="mt-4 text-xs font-semibold text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Histórico ({conversations.length})
            </h2>

            {conversations.length === 0 ? (
              <p className="mt-2 text-xs text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                Nenhuma conversa guardada ainda.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {conversations.map((conv) => {
                  const isCurrent = conv.id === activeConversationId;
                  return (
                    <li key={conv.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveConversationId(conv.id);
                          setActiveAgentId(conv.activeAgentId);
                        }}
                        className={`w-full cursor-pointer rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                          isCurrent
                            ? 'border-[#6a381f] bg-[#f4f49e] font-semibold text-[#6a381f] dark:border-[#ffffb3] dark:bg-[#2f1b0f] dark:text-[#ffffb3]'
                            : 'border-[#6a381f]/15 bg-transparent text-[#6a381f]/85 hover:bg-[#f4f49e]/60 dark:border-[#ffffb3]/15 dark:text-[#ffffb3]/85 dark:hover:bg-[#2f1b0f]/60'
                        }`}
                      >
                        <p className="truncate">{conv.title}</p>
                        <p className="mt-0.5 truncate text-[11px] font-normal text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                          {getAgentDisplayLabel(agents, conv.activeAgentId)} ·{' '}
                          {conv.mode}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          {/* Painel de Chat ou Modo Voz */}
          {voiceModeOpen ? (
            <VoiceModePanel
              agentName={activeAgent?.name || 'Abizmar Orquestrador'}
              agentSpecialty={activeAgent?.specialty || 'Coordenação'}
              organizationId={organizationId}
              userId={userId}
              providerOrigin={providerOrigin}
              agents={agents}
              language={selectedLanguage}
              onChangeLanguage={setSelectedLanguage}
              onSendVoiceMessage={async (spokenText, signal) => {
                const res = await dispatchMessage(spokenText, 'voice', signal);
                const labels = res.assistantMessage.participatingAgents.map(
                  (id) => getAgentDisplayLabel(agents, id),
                );
                return {
                  replyText: res.assistantMessage.content,
                  participatingLabels: labels,
                  status: res.assistantMessage.status,
                };
              }}
              onClose={() => setVoiceModeOpen(false)}
            />
          ) : (
            <section className="flex min-h-[540px] flex-col rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              {/* Barra de seleção dos 9 agentes, modo e lead em foco */}
              <div className="flex flex-wrap items-center gap-2.5 border-b border-[#6a381f]/15 px-4 py-3 dark:border-[#ffffb3]/15">
                <div className="min-w-[200px] flex-1">
                  <label
                    htmlFor="ai-agent-select"
                    className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75"
                  >
                    Agente selecionado (9 disponíveis)
                  </label>
                  <select
                    id="ai-agent-select"
                    value={activeAgentId}
                    onChange={(e) => setActiveAgentId(e.target.value as AgentId)}
                    className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} — {a.specialty}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    Modo de operação
                  </span>
                  <div
                    role="group"
                    aria-label="Modo de funcionamento"
                    className="flex items-center gap-1 rounded-lg bg-[#f4f49e] p-1 dark:bg-[#1a0e08]"
                  >
                    {(
                      [
                        { id: 'manual', label: 'Manual' },
                        { id: 'assisted', label: 'Assistido' },
                        { id: 'autonomous', label: 'Autónomo (Off)' },
                      ] as { id: ExecutionMode; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        aria-pressed={mode === m.id}
                        onClick={() => setMode(m.id)}
                        className={`min-h-[30px] cursor-pointer whitespace-nowrap rounded px-2.5 text-[11px] font-semibold transition-colors ${
                          mode === m.id
                            ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                            : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {leads.length > 0 && (
                  <div className="min-w-[180px]">
                    <label
                      htmlFor="ai-lead-context"
                      className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75"
                    >
                      Lead / Cliente em foco (opcional)
                    </label>
                    <select
                      id="ai-lead-context"
                      value={selectedLeadId}
                      onChange={(e) => setSelectedLeadId(e.target.value)}
                      className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                    >
                      <option value="">Toda a plataforma e base de dados</option>
                      {leads.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.stage})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="ai-language-select"
                    className="mb-1 block text-[11px] font-medium text-[#6a381f]/75 dark:text-[#ffffb3]/75"
                  >
                    Idioma (Texto e Voz)
                  </label>
                  <select
                    id="ai-language-select"
                    aria-label="Idioma do Abizmar AI"
                    value={selectedLanguage}
                    onChange={(e) =>
                      setSelectedLanguage(e.target.value as AiLanguage)
                    }
                    className="min-h-[38px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {AI_LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {isSpeechSynthesisSupported() && (
                  <div className="self-end">
                    <button
                      type="button"
                      aria-pressed={autoSpeakReplies}
                      onClick={() => {
                        const next = !autoSpeakReplies;
                        setAutoSpeakReplies(next);
                        if (!next) stopAnyAudioPlayback();
                      }}
                      title="Ler respostas em voz alta automaticamente"
                      className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                        autoSpeakReplies
                          ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                          : 'border-[#6a381f]/25 bg-[#f4f49e] text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]'
                      }`}
                    >
                      {autoSpeakReplies ? (
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Voz automática</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Mensagens */}
              <div className="flex-1 space-y-4 overflow-y-auto p-4">
                {messages.length === 0 && !optimisticUserMessage ? (
                  <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center">
                    <Bot
                      className="h-9 w-9 text-[#6a381f]/70 dark:text-[#ffffb3]/70"
                      aria-hidden="true"
                    />
                    <h2 className="font-display mt-3 text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      {activeAgent?.name || 'Abizmar Orquestrador'}
                    </h2>
                    <p className="mt-1 max-w-lg text-xs leading-relaxed text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      {activeAgent?.description}
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {(selectedLanguage === 'en-US' ||
                      selectedLanguage === 'en-GB'
                        ? [
                            'Give me a complete summary of all CRM sections (Funnel, Today, Agenda, List) and database state.',
                            'What appointments are on the Agenda, what was spoken, and what needs to be treated next?',
                            'Analyse our sales pipeline, urgent leads, and suggest the next commercial action.',
                          ]
                        : [
                            'Faça um resumo completo de todas as secções da plataforma (Funil, Hoje, Agenda, Lista) e da base de dados.',
                            'Quais são as marcações na Agenda, o que se falou e o que será tratado?',
                            'Analise o pipeline de vendas, os leads urgentes e recomende os próximos passos.',
                          ]
                      ).map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => setInputText(prompt)}
                          className="cursor-pointer rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] px-3 py-1.5 text-left text-xs text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <>
                    {messages.map((msg) => {
                      const isUser = msg.role === 'user';
                      const isSpeakingThis = speakingMessageId === msg.id;
                      return (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[88%] rounded-xl border px-4 py-3 text-sm leading-relaxed ${
                              isUser
                                ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                                : msg.status === 'refused' ||
                                    msg.status === 'error'
                                  ? 'border-[#C2410C]/40 bg-[#FDEADF] text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]'
                                  : 'border-[#6a381f]/20 bg-[#f4f49e] text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]'
                            }`}
                          >
                            {isUser && msg.inputChannel === 'voice' && (
                              <div className="mb-1 inline-flex items-center gap-1 text-[10px] font-semibold opacity-80">
                                <Mic className="h-3 w-3" aria-hidden="true" />
                                <span>Enviado por voz</span>
                              </div>
                            )}

                            {!isUser && (
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold opacity-85">
                                <div className="flex flex-wrap items-center gap-x-2">
                                  <span>
                                    {msg.participatingAgents.length > 0
                                      ? msg.participatingAgents
                                          .map((id) =>
                                            getAgentDisplayLabel(agents, id),
                                          )
                                          .join(' · ')
                                      : getAgentDisplayLabel(agents, msg.agentId)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {msg.status === 'awaiting_approval'
                                      ? 'Modo assistido (aguarda aprovação)'
                                      : msg.status === 'refused'
                                        ? 'Recusado por política'
                                        : msg.status === 'error'
                                          ? 'Erro de execução'
                                          : 'Concluído'}
                                  </span>
                                  {msg.processingTimeMs ? (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-num">
                                        {msg.processingTimeMs} ms
                                      </span>
                                    </>
                                  ) : null}
                                  {msg.providerOrigin && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono-num">
                                        {msg.providerOrigin === 'gemini'
                                          ? 'Gemini IA'
                                          : msg.providerOrigin === 'openai'
                                            ? 'OpenAI'
                                            : 'Motor Local'}
                                      </span>
                                    </>
                                  )}
                                </div>

                                {(isSpeechSynthesisSupported() ||
                                  providerOrigin === 'openai' ||
                                  providerOrigin === 'gemini') && (
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleSpeakMessage(msg)}
                                    aria-label={
                                      isSpeakingThis
                                        ? 'Parar leitura em voz'
                                        : 'Ouvir resposta em voz'
                                    }
                                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold hover:bg-[#6a381f]/10 dark:hover:bg-[#ffffb3]/10"
                                  >
                                    {isSpeakingThis ? (
                                      <>
                                        <VolumeX
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Parar</span>
                                      </>
                                    ) : (
                                      <>
                                        <Volume2
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Ouvir</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                            )}
                            {msg.attachments && msg.attachments.length > 0 && (
                              <div className="mb-2 flex flex-wrap gap-2">
                                {msg.attachments.map((att) =>
                                  att.kind === 'image' && att.dataUrl ? (
                                    <button
                                      key={att.id}
                                      type="button"
                                      onClick={() =>
                                        setLightboxImage({
                                          url: att.dataUrl as string,
                                          name: att.name,
                                        })
                                      }
                                      className="group cursor-pointer overflow-hidden rounded-lg border border-current/20"
                                      aria-label={`Ampliar imagem ${att.name}`}
                                    >
                                      <img
                                        src={att.dataUrl}
                                        alt={att.name}
                                        className="max-h-40 max-w-[200px] object-cover transition-transform group-hover:scale-[1.02]"
                                      />
                                    </button>
                                  ) : (
                                    <span
                                      key={att.id}
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 bg-black/10 px-2.5 py-1 text-xs font-medium"
                                    >
                                      <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span className="max-w-[180px] truncate">{att.name}</span>
                                      <span className="text-[10px] opacity-75">
                                        {formatFileSize(att.sizeBytes)}
                                      </span>
                                    </span>
                                  ),
                                )}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap">
                              {msg.content}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {optimisticUserMessage && (
                      <div className="flex flex-col items-end">
                        <div className="max-w-[88%] rounded-xl border border-[#6a381f] bg-[#6a381f] px-4 py-3 text-sm leading-relaxed text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                          {optimisticUserMessage.attachments.length > 0 && (
                            <div className="mb-2 flex flex-wrap gap-2">
                              {optimisticUserMessage.attachments.map((att) =>
                                att.kind === 'image' && att.dataUrl ? (
                                  <img
                                    key={att.id}
                                    src={att.dataUrl}
                                    alt={att.name}
                                    className="max-h-40 max-w-[200px] rounded-lg border border-current/20 object-cover"
                                  />
                                ) : (
                                  <span
                                    key={att.id}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-current/25 bg-black/10 px-2.5 py-1 text-xs font-medium"
                                  >
                                    <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span className="max-w-[180px] truncate">{att.name}</span>
                                    <span className="text-[10px] opacity-75">
                                      {formatFileSize(att.sizeBytes)}
                                    </span>
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                          <div className="whitespace-pre-wrap">
                            {optimisticUserMessage.text}
                          </div>
                        </div>
                      </div>
                    )}

                    {sending && (
                      <div className="flex flex-col items-start">
                        <div className="max-w-[88%] rounded-xl border border-[#6a381f]/20 bg-[#f4f49e] px-4 py-3 text-xs font-semibold text-[#6a381f]/85 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]/85">
                          <span className="inline-flex items-center gap-2">
                            <Bot
                              className="h-4 w-4 animate-pulse"
                              aria-hidden="true"
                            />
                            <span>
                              Abizmar AI a analisar a plataforma e a base de dados...
                            </span>
                          </span>
                        </div>
                      </div>
                    )}
                  </>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer com anexos (+) + texto + ditar por voz + Modo Voz ao vivo */}
              <form
                onSubmit={handleSend}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isDraggingFiles) setIsDraggingFiles(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setIsDraggingFiles(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(false);
                  if (e.dataTransfer?.files?.length) {
                    void handleAddFiles(e.dataTransfer.files);
                  }
                }}
                className={`border-t p-3.5 transition-colors ${
                  isDraggingFiles
                    ? 'border-[#6a381f] bg-[#f4f49e]/70 dark:border-[#ffffb3] dark:bg-[#2f1b0f]/70'
                    : 'border-[#6a381f]/15 dark:border-[#ffffb3]/15'
                }`}
              >
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleAddFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.csv,.md,.json,.doc,.docx,.xls,.xlsx,.xml,.html,.rtf,text/*,application/pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handleAddFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />

                {pendingAttachments.length > 0 && (
                  <div className="mb-2.5 flex flex-wrap gap-2">
                    {pendingAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] py-1 pr-1.5 pl-1.5 text-xs text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                      >
                        {att.kind === 'image' && att.dataUrl ? (
                          <img
                            src={att.dataUrl}
                            alt={att.name}
                            className="h-8 w-8 rounded object-cover"
                          />
                        ) : (
                          <span className="flex h-8 w-8 items-center justify-center rounded bg-[#6a381f]/10 dark:bg-[#ffffb3]/10">
                            <FileText className="h-4 w-4" aria-hidden="true" />
                          </span>
                        )}
                        <div className="max-w-[160px] leading-tight">
                          <p className="truncate font-semibold">{att.name}</p>
                          <p className="text-[10px] opacity-70">
                            {formatFileSize(att.sizeBytes)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.id)}
                          aria-label={`Remover anexo ${att.name}`}
                          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-[#6a381f]/15 dark:hover:bg-[#ffffb3]/15"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {dictating && (
                  <div className="mb-2 flex items-center justify-between rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 py-1.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
                    <span className="inline-flex items-center gap-1.5">
                      <Mic className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                      A ouvir ditado (
                      {AI_LANGUAGE_OPTIONS.find((o) => o.id === selectedLanguage)
                        ?.label || selectedLanguage}
                      )... fale agora
                    </span>
                    <button
                      type="button"
                      onClick={stopDictation}
                      className="cursor-pointer underline"
                    >
                      Concluir ditado
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-end gap-2">
                  <div ref={attachMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setAttachMenuOpen((prev) => !prev)}
                      aria-expanded={attachMenuOpen}
                      aria-haspopup="menu"
                      title="Adicionar imagem ou ficheiro"
                      aria-label="Adicionar imagem ou ficheiro"
                      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                        attachMenuOpen
                          ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                          : 'border-[#6a381f]/25 bg-[#f4f49e] text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]'
                      }`}
                    >
                      <Plus className="h-5 w-5" aria-hidden="true" />
                    </button>

                    {attachMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Opções de anexo"
                        className="absolute bottom-full left-0 z-30 mb-2 w-52 overflow-hidden rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] py-1 shadow-lg dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => imageInputRef.current?.click()}
                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                        >
                          <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Adicionar imagem</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => fileInputRef.current?.click()}
                          className="flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-left text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                        >
                          <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Adicionar ficheiro</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <textarea
                    rows={2}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onPaste={(e) => {
                      const items = e.clipboardData?.files;
                      if (items && items.length > 0) {
                        void handleAddFiles(items);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend(e);
                      }
                    }}
                    placeholder={`Escreva, anexe ou fale com ${activeAgent?.name || 'Abizmar AI'}...`}
                    aria-label="Mensagem para o Abizmar AI"
                    className="min-w-[200px] flex-1 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45"
                  />

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleDictation()}
                      aria-pressed={dictating}
                      title={
                        dictating
                          ? 'Parar ditado por voz'
                          : 'Ditar mensagem por voz (Microfone)'
                      }
                      aria-label={
                        dictating ? 'Parar ditado' : 'Ditar por voz'
                      }
                      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                        dictating
                          ? 'border-[#C2410C] bg-[#C2410C] text-[#ffffb3]'
                          : 'border-[#6a381f]/25 bg-[#f4f49e] text-[#6a381f] hover:bg-[#e9e989] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]'
                      }`}
                    >
                      {dictating ? (
                        <MicOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Mic className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        stopDictation();
                        stopAnyAudioPlayback();
                        setVoiceModeOpen(true);
                      }}
                      title="Abrir modo conversa por voz em tempo real"
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/30 bg-[#f4f49e] px-3 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#e9e989] dark:border-[#ffffb3]/30 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                    >
                      <AudioLines className="h-4 w-4" aria-hidden="true" />
                      <span>Modo Voz</span>
                    </button>

                    {sending ? (
                      <button
                        type="button"
                        onClick={handleAbort}
                        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#9A3412]"
                      >
                        <Square className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Interromper</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!inputText.trim() && pendingAttachments.length === 0}
                        className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Enviar</span>
                      </button>
                    )}
                  </div>
                </div>
              </form>
            </section>
          )}
        </div>
      )}

      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pré-visualização de ${lightboxImage.name}`}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-[92vw] overflow-hidden rounded-xl border border-[#ffffb3]/30 bg-[#1a0e08] p-2 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between gap-4 px-2 pt-1 text-xs text-[#ffffb3]">
              <span className="truncate font-semibold">{lightboxImage.name}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label="Fechar imagem"
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[78vh] max-w-[86vw] rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </WrapperTag>
  );
}
