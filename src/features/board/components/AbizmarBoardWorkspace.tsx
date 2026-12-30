import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignEndHorizontal,
  AlignStartHorizontal,
  AlignVerticalJustifyCenter,
  ArrowRightLeft,
  Brain,
  Copy,
  Download,
  FolderOpen,
  Frame,
  GitBranch,
  Group,
  Hand,
  Kanban,
  Layers,
  LayoutTemplate,
  Link2,
  Lock,
  MessageSquare,
  MousePointer2,
  Network,
  Redo2,
  Save,
  Share2,
  StickyNote,
  Table2,
  Target,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Unlock,
  Upload,
  Workflow,
  CalendarRange,
} from 'lucide-react';
import type {
  AuthUser,
  CrmSettings,
  Lead,
  OrganizationSummary,
} from '../../../types/crm';
import type { EnterpriseStructureSnapshot } from '../../../types/enterprise';
import {
  BOARD_PALETTE_SWATCHES,
  type AnchorSide,
  type BoardCategory,
  type BoardComment,
  type BoardConnector,
  type BoardDocument,
  type BoardElement,
  type BoardPresenceUser,
  type BoardRealtimeEvent,
  type BoardToolId,
  type BoardViewport,
  type BoardVisibility,
  type FlowchartShape,
  type KanbanCardItem,
} from '../types/board';
import {
  BOARD_TEMPLATES,
  type BoardTemplateContext,
  type BoardTemplateDefinition,
} from '../data/boardTemplates';
import {
  deleteBoardDocument,
  loadBoardsForWorkspace,
  saveBoardDocument,
  subscribeBoardCollaboration,
  type BoardPersistenceMode,
  type BoardRealtimeHandle,
} from '../services/boardStorage';
import type { BrainBoardGenerationResult } from '../services/brainBoardGenerator';
import {
  exportBoardAsJson,
  exportBoardAsPdf,
  exportBoardAsPng,
  exportBoardAsSvg,
} from '../utils/boardExport';
import { BoardCanvas } from './BoardCanvas';
import { BoardBrainAssistantDrawer } from './BoardBrainAssistantDrawer';
import { BoardCrmConvertModal } from './BoardCrmConvertModal';
import {
  BoardCommentsDrawer,
  BoardManagerModal,
  BoardShareModal,
  BoardTemplatesModal,
} from './BoardModals';

interface AbizmarBoardWorkspaceProps {
  authUser: AuthUser;
  activeOrg: OrganizationSummary | null;
  organizationId: string;
  leads: Lead[];
  settings: CrmSettings;
  enterpriseStructure: EnterpriseStructureSnapshot;
  onCreateLead?: (lead: Lead) => Promise<{ ok: boolean; error?: string }>;
  pendingBrainPrompt?: string | null;
  onClearPendingBrainPrompt?: () => void;
}

const PRESENCE_COLORS = ['#0284C7', '#16A34A', '#D97706', '#9333EA', '#DC2626', '#0D9488'];

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyBoard(
  organizationId: string,
  userId: string,
  title: string,
  category: BoardCategory = 'Estratégia',
  elements: BoardElement[] = [],
  connectors: BoardConnector[] = [],
): BoardDocument {
  const now = Date.now();
  return {
    id: makeId('board'),
    organizationId,
    title,
    description: '',
    category,
    visibility: 'organization',
    sharedUserIds: [],
    elements,
    connectors,
    comments: [],
    viewport: { x: 60, y: 60, zoom: 0.9 },
    version: 1,
    createdBy: userId,
    updatedBy: userId,
    createdAt: now,
    updatedAt: now,
  };
}

const TOOLS: { id: BoardToolId; label: string; shortcut: string; icon: typeof MousePointer2 }[] = [
  { id: 'select', label: 'Selecionar', shortcut: 'V', icon: MousePointer2 },
  { id: 'pan', label: 'Mover canvas', shortcut: 'H', icon: Hand },
  { id: 'sticky', label: 'Post-it', shortcut: 'N', icon: StickyNote },
  { id: 'mindmap', label: 'Mapa mental', shortcut: 'M', icon: GitBranch },
  { id: 'flowchart', label: 'Fluxograma', shortcut: 'F', icon: Workflow },
  { id: 'orgnode', label: 'Organograma', shortcut: 'O', icon: Network },
  { id: 'kanban', label: 'Quadro Kanban', shortcut: 'K', icon: Kanban },
  { id: 'table', label: 'Tabela', shortcut: 'T', icon: Table2 },
  { id: 'timeline', label: 'Timeline', shortcut: 'L', icon: CalendarRange },
  { id: 'goal', label: 'Meta visual', shortcut: 'G', icon: Target },
  { id: 'text', label: 'Texto', shortcut: 'X', icon: Type },
  { id: 'frame', label: 'Frame / Grupo', shortcut: 'R', icon: Frame },
  { id: 'connect', label: 'Ligação', shortcut: 'C', icon: Link2 },
];

export function AbizmarBoardWorkspace({
  authUser,
  activeOrg,
  organizationId,
  leads,
  settings,
  enterpriseStructure,
  onCreateLead,
  pendingBrainPrompt,
  onClearPendingBrainPrompt,
}: AbizmarBoardWorkspaceProps) {
  const sessionClientId = useRef(makeId('cli')).current;
  const userColor = useMemo(() => {
    const hash = authUser.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    return PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
  }, [authUser.id]);

  const [boards, setBoards] = useState<BoardDocument[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string>('');
  const [persistenceMode, setPersistenceMode] = useState<BoardPersistenceMode>('local');
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  // History stacks for undo/redo
  const [past, setPast] = useState<{ elements: BoardElement[]; connectors: BoardConnector[] }[]>([]);
  const [future, setFuture] = useState<{ elements: BoardElement[]; connectors: BoardConnector[] }[]>([]);

  // Active interaction states
  const [tool, setTool] = useState<BoardToolId>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [connectingFrom, setConnectingFrom] = useState<{ id: string; side: AnchorSide } | null>(null);
  const [remoteUsers, setRemoteUsers] = useState<BoardPresenceUser[]>([]);

  // Modals / Drawers
  const [managerOpen, setManagerOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [brainOpen, setBrainOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [commentsElementId, setCommentsElementId] = useState<string | null>(null);
  const [convertTarget, setConvertTarget] = useState<{
    element: BoardElement;
    kanbanCard?: KanbanCardItem;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const importInputRef = useRef<HTMLInputElement>(null);
  const realtimeRef = useRef<BoardRealtimeHandle | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBroadcastMoveRef = useRef(0);
  const lastCursorSentRef = useRef(0);

  const templateContext: BoardTemplateContext = useMemo(
    () => ({
      orgName: activeOrg?.name || 'ABIZMAR',
      leads,
      settings,
      enterpriseStructure,
      userName: authUser.name || 'Equipa',
      userId: authUser.id,
    }),
    [activeOrg?.name, authUser.id, authUser.name, enterpriseStructure, leads, settings],
  );

  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) || boards[0] || null,
    [boards, activeBoardId],
  );

  const showNotice = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }, []);

  // Load boards on mount / org switch
  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadBoardsForWorkspace({ organizationId, userId: authUser.id }).then((res) => {
      if (!active) return;
      setPersistenceMode(res.mode);
      setStorageWarning(res.warning || null);
      if (res.boards.length > 0) {
        setBoards(res.boards);
        setActiveBoardId(res.boards[0].id);
      } else {
        const starterTpl = BOARD_TEMPLATES[0].build({
          orgName: activeOrg?.name || 'ABIZMAR',
          leads,
          settings,
          enterpriseStructure,
          userName: authUser.name || 'Equipa',
          userId: authUser.id,
        });
        const starter = createEmptyBoard(
          organizationId,
          authUser.id,
          `Estratégia Comercial — ${activeOrg?.name || 'ABIZMAR'}`,
          'Estratégia',
          starterTpl.elements,
          starterTpl.connectors,
        );
        setBoards([starter]);
        setActiveBoardId(starter.id);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, authUser.id]);

  // Open BRAIN drawer automatically if launched from chat
  useEffect(() => {
    if (pendingBrainPrompt) {
      setBrainOpen(true);
      onClearPendingBrainPrompt?.();
    }
  }, [pendingBrainPrompt, onClearPendingBrainPrompt]);

  // Persist active board debounced
  const scheduleSave = useCallback(
    (boardToSave: BoardDocument, allBoardsSnapshot: BoardDocument[]) => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      setSaveState('saving');
      setSaveError(null);
      saveTimerRef.current = setTimeout(() => {
        void saveBoardDocument({
          board: boardToSave,
          userId: authUser.id,
          mode: persistenceMode,
          allLocalBoards: allBoardsSnapshot,
        }).then((res) => {
          if (res.ok) {
            setSaveState('saved');
            if (res.mode !== persistenceMode) setPersistenceMode(res.mode);
          } else {
            setSaveState('error');
            setSaveError(res.error || 'Erro ao guardar quadro.');
          }
        });
      }, 450);
    },
    [authUser.id, persistenceMode],
  );

  // Subscribe Realtime Collaboration channel for active board
  useEffect(() => {
    if (!activeBoard?.id) return;
    realtimeRef.current?.dispose();
    const handle = subscribeBoardCollaboration({
      organizationId,
      boardId: activeBoard.id,
      clientId: sessionClientId,
      currentUser: {
        userId: authUser.id,
        name: authUser.name || 'Utilizador',
        color: userColor,
        cursorX: 0,
        cursorY: 0,
        lastSeenAt: Date.now(),
      },
      onRemoteEvent: (evt: BoardRealtimeEvent) => {
        if (evt.kind === 'cursor:moved') {
          setRemoteUsers((prev) => [
            ...prev.filter((u) => u.userId !== evt.presence.userId),
            evt.presence,
          ]);
          return;
        }
        setBoards((prev) =>
          prev.map((b) => {
            if (b.id !== activeBoard.id) return b;
            if (evt.kind === 'element:upsert') {
              // Avoid overwriting element currently selected locally to prevent jitter
              if (selectedIds.includes(evt.element.id)) return b;
              const exists = b.elements.some((e) => e.id === evt.element.id);
              const elements = exists
                ? b.elements.map((e) => (e.id === evt.element.id ? evt.element : e))
                : [...b.elements, evt.element];
              return { ...b, elements, updatedAt: Date.now() };
            }
            if (evt.kind === 'element:delete') {
              const delSet = new Set(evt.elementIds);
              return {
                ...b,
                elements: b.elements.filter((e) => !delSet.has(e.id)),
                connectors: b.connectors.filter((c) => !delSet.has(c.fromId) && !delSet.has(c.toId)),
              };
            }
            if (evt.kind === 'connector:upsert') {
              const exists = b.connectors.some((c) => c.id === evt.connector.id);
              const connectors = exists
                ? b.connectors.map((c) => (c.id === evt.connector.id ? evt.connector : c))
                : [...b.connectors, evt.connector];
              return { ...b, connectors };
            }
            if (evt.kind === 'connector:delete') {
              return { ...b, connectors: b.connectors.filter((c) => c.id !== evt.connectorId) };
            }
            if (evt.kind === 'comment:upsert') {
              const exists = b.comments.some((c) => c.id === evt.comment.id);
              const comments = exists
                ? b.comments.map((c) => (c.id === evt.comment.id ? evt.comment : c))
                : [...b.comments, evt.comment];
              return { ...b, comments };
            }
            if (evt.kind === 'board:sync') {
              return { ...evt.board };
            }
            return b;
          }),
        );
      },
      onPresenceChange: setRemoteUsers,
    });
    realtimeRef.current = handle;
    return () => {
      handle.dispose();
      realtimeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organizationId, activeBoard?.id, authUser.id, authUser.name, userColor, sessionClientId]);

  const mutateActiveBoard = useCallback(
    (
      updater: (board: BoardDocument) => BoardDocument,
      recordHistory = true,
    ) => {
      if (!activeBoard) return;
      if (recordHistory) {
        setPast((p) => [...p.slice(-30), { elements: activeBoard.elements, connectors: activeBoard.connectors }]);
        setFuture([]);
      }
      const nextBoard = { ...updater(activeBoard), updatedAt: Date.now(), updatedBy: authUser.id };
      setBoards((prev) => {
        const nextAll = prev.map((b) => (b.id === nextBoard.id ? nextBoard : b));
        scheduleSave(nextBoard, nextAll);
        return nextAll;
      });
    },
    [activeBoard, authUser.id, scheduleSave],
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0 || !activeBoard) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [{ elements: activeBoard.elements, connectors: activeBoard.connectors }, ...f.slice(0, 29)]);
    mutateActiveBoard(
      (b) => ({ ...b, elements: previous.elements, connectors: previous.connectors }),
      false,
    );
  }, [past, activeBoard, mutateActiveBoard]);

  const handleRedo = useCallback(() => {
    if (future.length === 0 || !activeBoard) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, { elements: activeBoard.elements, connectors: activeBoard.connectors }]);
    mutateActiveBoard(
      (b) => ({ ...b, elements: next.elements, connectors: next.connectors }),
      false,
    );
  }, [future, activeBoard, mutateActiveBoard]);

  const createElementAt = useCallback(
    (type: BoardToolId, x: number, y: number) => {
      if (!activeBoard) return;
      const now = Date.now();
      const maxZ = activeBoard.elements.reduce((m, e) => Math.max(m, e.zIndex), 1);

      let el: BoardElement;
      if (type === 'sticky') {
        el = { id: makeId('st'), type: 'sticky', x, y, width: 220, height: 150, title: 'Nova ideia', content: 'Duplo clique para editar...', color: '#FFFFB3', textColor: '#3D2212', zIndex: maxZ + 1, updatedAt: now, updatedBy: authUser.id };
      } else if (type === 'mindmap') {
        el = { id: makeId('mm'), type: 'mindmap', x, y, width: 210, height: 92, title: 'Novo conceito', content: 'Clique em + Ramo para expandir', color: '#FDE68A', textColor: '#451A03', zIndex: maxZ + 1, meta: { level: 0 }, updatedAt: now, updatedBy: authUser.id };
      } else if (type === 'flowchart') {
        el = { id: makeId('fc'), type: 'flowchart', x, y, width: 200, height: 86, title: 'Etapa do Processo', content: 'Descrição operacional', color: '#BAE6FD', textColor: '#0C4A6E', zIndex: maxZ + 1, meta: { shape: 'rounded' }, updatedAt: now, updatedBy: authUser.id };
      } else if (type === 'orgnode') {
        el = { id: makeId('org'), type: 'orgnode', x, y, width: 225, height: 108, title: 'Departamento / Área', content: 'Unidade empresarial', color: '#F5EFE6', textColor: '#2D1A0E', zIndex: maxZ + 1, meta: { role: 'Cargo / Função', person: 'Responsável' }, updatedAt: now, updatedBy: authUser.id };
      } else if (type === 'kanban') {
        el = {
          id: makeId('kb'),
          type: 'kanban',
          x,
          y,
          width: 720,
          height: 410,
          title: 'Quadro Kanban',
          content: '',
          color: '#FFFFFF',
          textColor: '#2D1A0E',
          zIndex: maxZ + 1,
          meta: {
            columns: [
              { id: 'c1', title: 'A fazer', color: '#BAE6FD', cards: [{ id: makeId('kc'), title: 'Definir prioridades' }] },
              { id: 'c2', title: 'Em curso', color: '#FDE68A', cards: [] },
              { id: 'c3', title: 'Concluído', color: '#BBF7D0', cards: [] },
            ],
          },
          updatedAt: now,
          updatedBy: authUser.id,
        };
      } else if (type === 'table') {
        el = {
          id: makeId('tbl'),
          type: 'table',
          x,
          y,
          width: 580,
          height: 240,
          title: 'Tabela Estrutural',
          content: '',
          color: '#FFFFFF',
          textColor: '#2D1A0E',
          zIndex: maxZ + 1,
          meta: {
            headers: ['Item', 'Responsável', 'Prazo', 'Estado'],
            rows: [
              ['Ação principal', authUser.name || 'Equipa', 'Esta semana', 'Em curso'],
              ['Revisão', 'Gestão', 'Próxima semana', 'Planeado'],
            ],
          },
          updatedAt: now,
          updatedBy: authUser.id,
        };
      } else if (type === 'timeline') {
        el = {
          id: makeId('tl'),
          type: 'timeline',
          x,
          y,
          width: 680,
          height: 260,
          title: 'Planeamento & Timeline',
          content: '',
          color: '#FFFFFF',
          textColor: '#2D1A0E',
          zIndex: maxZ + 1,
          meta: {
            periodLabel: '4 Semanas',
            milestones: [
              { id: makeId('ms'), title: 'Fase 1 — Descoberta', owner: authUser.name || 'Equipa', startPct: 0, durationPct: 30, progress: 50, color: '#6A381F' },
              { id: makeId('ms'), title: 'Fase 2 — Execução', owner: 'Comercial', startPct: 26, durationPct: 44, progress: 10, color: '#0284C7' },
              { id: makeId('ms'), title: 'Fase 3 — Revisão', owner: 'Direção', startPct: 68, durationPct: 32, progress: 0, color: '#16A34A' },
            ],
          },
          updatedAt: now,
          updatedBy: authUser.id,
        };
      } else if (type === 'goal') {
        el = {
          id: makeId('gl'),
          type: 'goal',
          x,
          y,
          width: 245,
          height: 132,
          title: 'Meta Comercial',
          content: 'Clique em converter para criar meta real no CRM.',
          color: '#FFFFB3',
          textColor: '#3D2212',
          zIndex: maxZ + 1,
          meta: { goalKind: 'financial', currencyCode: 'AOA', periodicity: 'monthly', targetAmount: 0 },
          updatedAt: now,
          updatedBy: authUser.id,
        };
      } else if (type === 'frame') {
        el = { id: makeId('fr'), type: 'frame', x, y, width: 460, height: 320, title: 'Secção / Grupo', content: 'Organize elementos relacionados aqui.', color: '#F5EFE6', textColor: '#6A381F', zIndex: 0, updatedAt: now, updatedBy: authUser.id };
      } else {
        el = { id: makeId('tx'), type: 'text', x, y, width: 280, height: 76, title: 'Título ou anotação', content: 'Duplo clique para editar o texto.', color: '#FFFFFF', textColor: '#2D1A0E', zIndex: maxZ + 1, updatedAt: now, updatedBy: authUser.id };
      }

      mutateActiveBoard((b) => ({ ...b, elements: [...b.elements, el] }));
      realtimeRef.current?.broadcast({ kind: 'element:upsert', clientId: sessionClientId, element: el });
      setSelectedIds([el.id]);
      setTool('select');
    },
    [activeBoard, authUser.id, authUser.name, mutateActiveBoard, sessionClientId],
  );

  const handleUpdateElement = useCallback(
    (id: string, patch: Partial<BoardElement>, commitHistory = true) => {
      if (!activeBoard) return;
      mutateActiveBoard(
        (b) => ({
          ...b,
          elements: b.elements.map((e) => (e.id === id ? { ...e, ...patch, updatedAt: Date.now() } : e)),
        }),
        commitHistory,
      );
      const now = Date.now();
      if (commitHistory || now - lastBroadcastMoveRef.current > 90) {
        lastBroadcastMoveRef.current = now;
        const target = activeBoard.elements.find((e) => e.id === id);
        if (target) {
          realtimeRef.current?.broadcast({
            kind: 'element:upsert',
            clientId: sessionClientId,
            element: { ...target, ...patch, updatedAt: now },
          });
        }
      }
    },
    [activeBoard, mutateActiveBoard, sessionClientId],
  );

  const handleMoveElementsEnd = useCallback(
    (updates: { id: string; x: number; y: number }[]) => {
      if (!activeBoard) return;
      const map = new Map(updates.map((u) => [u.id, u]));
      mutateActiveBoard((b) => ({
        ...b,
        elements: b.elements.map((e) => {
          const u = map.get(e.id);
          return u ? { ...e, x: u.x, y: u.y, updatedAt: Date.now() } : e;
        }),
      }), true);
      for (const u of updates) {
        const el = activeBoard.elements.find((e) => e.id === u.id);
        if (el) {
          realtimeRef.current?.broadcast({
            kind: 'element:upsert',
            clientId: sessionClientId,
            element: { ...el, x: u.x, y: u.y, updatedAt: Date.now() },
          });
        }
      }
    },
    [activeBoard, mutateActiveBoard, sessionClientId],
  );

  const handleAddMindmapChild = useCallback(
    (parent: BoardElement) => {
      if (!activeBoard) return;
      const now = Date.now();
      const child: BoardElement = {
        id: makeId('mm'),
        type: 'mindmap',
        x: parent.x + parent.width + 90,
        y: parent.y + (Math.random() * 80 - 40),
        width: 200,
        height: 86,
        title: 'Novo ramo',
        content: 'Duplo clique para editar',
        color: '#BAE6FD',
        textColor: '#0C4A6E',
        zIndex: parent.zIndex + 1,
        meta: { level: (parent.meta?.level || 0) + 1, parentId: parent.id },
        updatedAt: now,
        updatedBy: authUser.id,
      };
      const conn: BoardConnector = {
        id: makeId('c'),
        fromId: parent.id,
        toId: child.id,
        fromSide: 'right',
        toSide: 'left',
        style: 'bezier',
        color: '#6A381F',
        arrowEnd: true,
        updatedAt: now,
      };
      mutateActiveBoard((b) => ({
        ...b,
        elements: [...b.elements, child],
        connectors: [...b.connectors, conn],
      }));
      realtimeRef.current?.broadcast({ kind: 'element:upsert', clientId: sessionClientId, element: child });
      realtimeRef.current?.broadcast({ kind: 'connector:upsert', clientId: sessionClientId, connector: conn });
      setSelectedIds([child.id]);
    },
    [activeBoard, authUser.id, mutateActiveBoard, sessionClientId],
  );

  const handleCompleteConnect = useCallback(
    (toId: string, toSide: AnchorSide) => {
      if (!connectingFrom || connectingFrom.id === toId || !activeBoard) {
        setConnectingFrom(null);
        return;
      }
      const conn: BoardConnector = {
        id: makeId('c'),
        fromId: connectingFrom.id,
        toId,
        fromSide: connectingFrom.side,
        toSide,
        style: 'bezier',
        color: '#6A381F',
        arrowEnd: true,
        updatedAt: Date.now(),
      };
      mutateActiveBoard((b) => ({ ...b, connectors: [...b.connectors, conn] }));
      realtimeRef.current?.broadcast({ kind: 'connector:upsert', clientId: sessionClientId, connector: conn });
      setConnectingFrom(null);
      setTool('select');
    },
    [connectingFrom, activeBoard, mutateActiveBoard, sessionClientId],
  );

  const handleDeleteSelected = useCallback(() => {
    if (!activeBoard || selectedIds.length === 0) return;
    const delSet = new Set(selectedIds);
    mutateActiveBoard((b) => ({
      ...b,
      elements: b.elements.filter((e) => !delSet.has(e.id) || e.locked),
      connectors: b.connectors.filter((c) => !delSet.has(c.fromId) && !delSet.has(c.toId)),
    }));
    realtimeRef.current?.broadcast({ kind: 'element:delete', clientId: sessionClientId, elementIds: selectedIds });
    setSelectedIds([]);
  }, [activeBoard, selectedIds, mutateActiveBoard, sessionClientId]);

  const handleDuplicateSelected = useCallback(() => {
    if (!activeBoard || selectedIds.length === 0) return;
    const now = Date.now();
    const clones = activeBoard.elements
      .filter((e) => selectedIds.includes(e.id))
      .map((e, idx) => ({
        ...JSON.parse(JSON.stringify(e)) as BoardElement,
        id: makeId(e.type),
        x: e.x + 32,
        y: e.y + 32,
        zIndex: e.zIndex + idx + 1,
        updatedAt: now,
        updatedBy: authUser.id,
      }));
    mutateActiveBoard((b) => ({ ...b, elements: [...b.elements, ...clones] }));
    clones.forEach((el) => realtimeRef.current?.broadcast({ kind: 'element:upsert', clientId: sessionClientId, element: el }));
    setSelectedIds(clones.map((c) => c.id));
  }, [activeBoard, selectedIds, authUser.id, mutateActiveBoard, sessionClientId]);

  const handleGroupToggle = useCallback(() => {
    if (!activeBoard || selectedIds.length < 2) return;
    const selectedEls = activeBoard.elements.filter((e) => selectedIds.includes(e.id));
    const allSameGroup =
      selectedEls.every((e) => e.groupId) &&
      new Set(selectedEls.map((e) => e.groupId)).size === 1;
    const nextGroupId = allSameGroup ? null : makeId('grp');
    mutateActiveBoard((b) => ({
      ...b,
      elements: b.elements.map((e) =>
        selectedIds.includes(e.id) ? { ...e, groupId: nextGroupId } : e,
      ),
    }));
    showNotice(allSameGroup ? 'Elementos desagrupados.' : 'Elementos agrupados.');
  }, [activeBoard, selectedIds, mutateActiveBoard, showNotice]);

  const handleAlign = useCallback(
    (mode: 'left' | 'center' | 'right' | 'middle') => {
      if (!activeBoard || selectedIds.length < 2) return;
      const els = activeBoard.elements.filter((e) => selectedIds.includes(e.id));
      const minX = Math.min(...els.map((e) => e.x));
      const maxX = Math.max(...els.map((e) => e.x + e.width));
      const midX = (minX + maxX) / 2;
      const minY = Math.min(...els.map((e) => e.y));
      const maxY = Math.max(...els.map((e) => e.y + e.height));
      const midY = (minY + maxY) / 2;
      mutateActiveBoard((b) => ({
        ...b,
        elements: b.elements.map((e) => {
          if (!selectedIds.includes(e.id) || e.locked) return e;
          if (mode === 'left') return { ...e, x: minX };
          if (mode === 'right') return { ...e, x: maxX - e.width };
          if (mode === 'center') return { ...e, x: Math.round(midX - e.width / 2) };
          return { ...e, y: Math.round(midY - e.height / 2) };
        }),
      }));
    },
    [activeBoard, selectedIds, mutateActiveBoard],
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        handleGroupToggle();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }
      if (e.key === 'Escape') {
        setConnectingFrom(null);
        setTool('select');
        setSelectedIds([]);
        return;
      }

      const shortcutMatch = TOOLS.find((t) => t.shortcut.toLowerCase() === e.key.toLowerCase());
      if (shortcutMatch) {
        setTool(shortcutMatch.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleDeleteSelected, handleDuplicateSelected, handleGroupToggle, handleRedo, handleUndo, selectedIds.length]);

  const handleApplyTemplate = (tpl: BoardTemplateDefinition, mode: 'new' | 'append') => {
    const built = tpl.build(templateContext);
    if (mode === 'new' || !activeBoard) {
      const next = createEmptyBoard(
        organizationId,
        authUser.id,
        tpl.title,
        tpl.category,
        built.elements,
        built.connectors,
      );
      setBoards((prev) => {
        const all = [next, ...prev];
        scheduleSave(next, all);
        return all;
      });
      setActiveBoardId(next.id);
      setSelectedIds([]);
      showNotice(`Modelo "${tpl.title}" criado em novo quadro.`);
    } else {
      const maxX = activeBoard.elements.reduce((m, e) => Math.max(m, e.x + e.width), 0);
      const offsetX = activeBoard.elements.length > 0 ? maxX + 80 : 0;
      const idMap = new Map<string, string>();
      const shiftedEls = built.elements.map((el) => {
        const nid = makeId(el.type);
        idMap.set(el.id, nid);
        return { ...el, id: nid, x: el.x + offsetX };
      });
      const shiftedConns = built.connectors.map((c) => ({
        ...c,
        id: makeId('c'),
        fromId: idMap.get(c.fromId) || c.fromId,
        toId: idMap.get(c.toId) || c.toId,
      }));
      mutateActiveBoard((b) => ({
        ...b,
        elements: [...b.elements, ...shiftedEls],
        connectors: [...b.connectors, ...shiftedConns],
      }));
      showNotice(`Modelo "${tpl.title}" inserido no quadro atual.`);
    }
  };

  const handleBrainGenerated = (res: BrainBoardGenerationResult, mode: 'append' | 'new') => {
    if (mode === 'new' || !activeBoard) {
      const next = createEmptyBoard(
        organizationId,
        authUser.id,
        res.boardTitle,
        'Estratégia',
        res.elements,
        res.connectors,
      );
      setBoards((prev) => {
        const all = [next, ...prev];
        scheduleSave(next, all);
        return all;
      });
      setActiveBoardId(next.id);
      setSelectedIds([]);
    } else {
      const maxX = activeBoard.elements.reduce((m, e) => Math.max(m, e.x + e.width), 0);
      const offsetX = activeBoard.elements.length > 0 ? maxX + 80 : 0;
      const idMap = new Map<string, string>();
      const shiftedEls = res.elements.map((el) => {
        const nid = makeId(el.type);
        idMap.set(el.id, nid);
        return { ...el, id: nid, x: el.x + offsetX };
      });
      const shiftedConns = res.connectors.map((c) => ({
        ...c,
        id: makeId('c'),
        fromId: idMap.get(c.fromId) || c.fromId,
        toId: idMap.get(c.toId) || c.toId,
      }));
      mutateActiveBoard((b) => ({
        ...b,
        elements: [...b.elements, ...shiftedEls],
        connectors: [...b.connectors, ...shiftedConns],
      }));
      realtimeRef.current?.broadcast({
        kind: 'board:sync',
        clientId: sessionClientId,
        board: {
          ...activeBoard,
          elements: [...activeBoard.elements, ...shiftedEls],
          connectors: [...activeBoard.connectors, ...shiftedConns],
        },
      });
    }
    showNotice(res.summary);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<BoardDocument>;
      if (!Array.isArray(parsed.elements)) {
        showNotice('Ficheiro JSON inválido para ABIZMAR BOARD.');
        return;
      }
      const imported = createEmptyBoard(
        organizationId,
        authUser.id,
        `${parsed.title || 'Quadro importado'}`,
        parsed.category || 'Estratégia',
        parsed.elements,
        Array.isArray(parsed.connectors) ? parsed.connectors : [],
      );
      setBoards((prev) => {
        const all = [imported, ...prev];
        scheduleSave(imported, all);
        return all;
      });
      setActiveBoardId(imported.id);
      showNotice('Quadro importado com sucesso.');
    } catch {
      showNotice('Não foi possível ler o ficheiro JSON.');
    } finally {
      e.target.value = '';
    }
  };

  const selectedElements = activeBoard
    ? activeBoard.elements.filter((e) => selectedIds.includes(e.id))
    : [];
  const primarySelected = selectedElements.length === 1 ? selectedElements[0] : null;
  const commentElement = commentsElementId && activeBoard
    ? activeBoard.elements.find((e) => e.id === commentsElementId) || null
    : null;

  const isAdmin = activeOrg?.role === 'owner' || activeOrg?.role === 'admin';

  if (loading || !activeBoard) {
    return (
      <div className="flex h-[calc(100dvh-210px)] items-center justify-center rounded-xl border border-[#6A381F]/20 bg-[#FCFBF6] text-xs font-semibold text-[#6A381F]">
        A carregar ABIZMAR BOARD...
      </div>
    );
  }

  return (
    <div className="relative flex h-[calc(100dvh-186px)] min-h-[560px] flex-col overflow-hidden rounded-xl border border-[#6A381F]/25 bg-[#FCFBF6] text-[#2D1A0E] shadow-sm">
      {/* Top Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#6A381F]/15 bg-[#FFFFB3] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setManagerOpen(true)}
            className="inline-flex min-h-[34px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/25 bg-white px-2.5 text-xs font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Quadros ({boards.length})</span>
          </button>

          <input
            type="text"
            value={activeBoard.title}
            onChange={(e) => {
              const val = e.target.value;
              mutateActiveBoard((b) => ({ ...b, title: val }), false);
            }}
            aria-label="Título do quadro"
            className="font-display min-w-[140px] max-w-[300px] truncate rounded-md bg-transparent px-2 py-1 text-sm font-extrabold text-[#6A381F] outline-none hover:bg-black/5 focus:bg-white"
          />

          <span className="hidden items-center gap-1 text-[10px] font-semibold text-[#6A381F]/75 md:inline-flex">
            <Save className="h-3 w-3" />
            {saveState === 'saving'
              ? 'A guardar...'
              : saveState === 'error'
                ? 'Erro ao guardar'
                : persistenceMode === 'supabase'
                  ? 'Guardado (Supabase)'
                  : 'Guardado (Local)'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Active Collaborators */}
          {remoteUsers.length > 0 && (
            <div className="mr-1 flex items-center -space-x-1.5" title="Utilizadores ativos neste quadro">
              {remoteUsers.slice(0, 4).map((u) => (
                <span
                  key={u.userId}
                  style={{ backgroundColor: u.color }}
                  className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#FFFFB3] text-[10px] font-extrabold text-white"
                  title={u.name}
                >
                  {u.name.slice(0, 1).toUpperCase()}
                </span>
              ))}
            </div>
          )}

          <button
            type="button"
            disabled={past.length === 0}
            onClick={handleUndo}
            title="Desfazer (Ctrl+Z)"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#6A381F]/20 bg-white text-[#6A381F] hover:bg-[#F5EFE6] disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={handleRedo}
            title="Refazer (Ctrl+Shift+Z)"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[#6A381F]/20 bg-white text-[#6A381F] hover:bg-[#F5EFE6] disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setTemplatesOpen(true)}
            className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/25 bg-white px-2.5 text-[11px] font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
          >
            <LayoutTemplate className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Modelos</span>
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/25 bg-white px-2.5 text-[11px] font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Partilhar</span>
          </button>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/25 bg-white px-2.5 text-[11px] font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Exportar</span>
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 z-40 mt-1 w-44 rounded-xl border border-[#6A381F]/20 bg-white p-1.5 shadow-xl text-xs">
                <button
                  type="button"
                  onClick={() => {
                    exportBoardAsPng(activeBoard);
                    setExportMenuOpen(false);
                  }}
                  className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-semibold hover:bg-[#F5EFE6]"
                >
                  Imagem PNG
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportBoardAsSvg(activeBoard);
                    setExportMenuOpen(false);
                  }}
                  className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-semibold hover:bg-[#F5EFE6]"
                >
                  Vetor SVG
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportBoardAsPdf(activeBoard);
                    setExportMenuOpen(false);
                  }}
                  className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-semibold hover:bg-[#F5EFE6]"
                >
                  Documento PDF
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportBoardAsJson(activeBoard);
                    setExportMenuOpen(false);
                  }}
                  className="w-full cursor-pointer rounded-lg px-2.5 py-1.5 text-left font-semibold hover:bg-[#F5EFE6]"
                >
                  Backup JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    importInputRef.current?.click();
                    setExportMenuOpen(false);
                  }}
                  className="mt-1 flex w-full cursor-pointer items-center gap-1.5 rounded-lg border-t border-[#6A381F]/10 px-2.5 py-1.5 text-left font-semibold text-[#6A381F] hover:bg-[#F5EFE6]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Importar JSON</span>
                </button>
              </div>
            )}
            <input
              ref={importInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                void handleImportJson(e);
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              setCommentsElementId(null);
              setBrainOpen((v) => !v);
            }}
            className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6A381F] px-3 text-[11px] font-bold text-[#FFFFB3] shadow-xs hover:bg-[#532A16]"
          >
            <Brain className="h-3.5 w-3.5" />
            <span>BRAIN</span>
          </button>
        </div>
      </div>

      {/* Honest storage/migration notice strip */}
      {(storageWarning || saveError) && (
        <div className="flex items-center justify-between gap-2 border-b border-[#D97706]/25 bg-[#FEF3C7] px-3 py-1.5 text-[11px] font-medium text-[#78350F]">
          <span>{saveError || storageWarning}</span>
        </div>
      )}

      {/* Main Board Area */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Tool Rail */}
        <div className="z-20 flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[#6A381F]/15 bg-white py-2">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                title={`${t.label} (${t.shortcut})`}
                aria-label={t.label}
                onClick={() => {
                  setTool(t.id);
                  if (t.id !== 'connect') setConnectingFrom(null);
                }}
                className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                  active
                    ? 'bg-[#6A381F] text-[#FFFFB3]'
                    : 'text-[#6A381F]/80 hover:bg-[#F5EFE6] hover:text-[#6A381F]'
                }`}
              >
                <Icon className="h-4 w-4" />
              </button>
            );
          })}
        </div>

        {/* Infinite Canvas */}
        <div className="relative min-w-0 flex-1">
          <BoardCanvas
            elements={activeBoard.elements}
            connectors={activeBoard.connectors}
            comments={activeBoard.comments}
            viewport={activeBoard.viewport}
            tool={tool}
            selectedIds={selectedIds}
            connectingFromId={connectingFrom?.id || null}
            remoteUsers={remoteUsers}
            snapToGrid={snapToGrid}
            currencySymbol={settings.currencySymbol}
            onViewportChange={(vp: BoardViewport) => {
              setBoards((prev) =>
                prev.map((b) => (b.id === activeBoard.id ? { ...b, viewport: vp } : b)),
              );
            }}
            onSelectIds={setSelectedIds}
            onCanvasCreateAt={(x, y) => createElementAt(tool, x, y)}
            onUpdateElement={handleUpdateElement}
            onMoveElementsEnd={handleMoveElementsEnd}
            onAddMindmapChild={handleAddMindmapChild}
            onStartConnect={(elId, side) => setConnectingFrom({ id: elId, side })}
            onCompleteConnect={handleCompleteConnect}
            onCancelConnect={() => setConnectingFrom(null)}
            onDeleteConnector={(connId) => {
              mutateActiveBoard((b) => ({
                ...b,
                connectors: b.connectors.filter((c) => c.id !== connId),
              }));
              realtimeRef.current?.broadcast({
                kind: 'connector:delete',
                clientId: sessionClientId,
                connectorId: connId,
              });
              showNotice('Ligação removida.');
            }}
            onOpenComments={(elId) => {
              setBrainOpen(false);
              setCommentsElementId(elId);
            }}
            onOpenConvertCrm={(el, card) => setConvertTarget({ element: el, kanbanCard: card })}
            onToggleSnapGrid={() => setSnapToGrid((v) => !v)}
            onPointerWorldMove={(x, y) => {
              const now = Date.now();
              if (now - lastCursorSentRef.current > 120) {
                lastCursorSentRef.current = now;
                realtimeRef.current?.broadcast({
                  kind: 'cursor:moved',
                  clientId: sessionClientId,
                  presence: {
                    userId: authUser.id,
                    name: authUser.name || 'Utilizador',
                    color: userColor,
                    cursorX: x,
                    cursorY: y,
                    lastSeenAt: now,
                  },
                });
              }
            }}
          />

          {/* Floating Selection Action Toolbar */}
          {selectedElements.length > 0 && (
            <div className="pointer-events-auto absolute top-3 left-1/2 z-25 flex max-w-[95%] -translate-x-1/2 flex-wrap items-center gap-1 rounded-xl border border-[#6A381F]/25 bg-white/95 px-2 py-1.5 shadow-lg backdrop-blur-xs">
              {/* Swatches */}
              <div className="flex items-center gap-1 pr-1.5 border-r border-[#6A381F]/15">
                {BOARD_PALETTE_SWATCHES.slice(0, 6).map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    title={`Cor: ${sw.label}`}
                    onClick={() => {
                      mutateActiveBoard((b) => ({
                        ...b,
                        elements: b.elements.map((e) =>
                          selectedIds.includes(e.id)
                            ? { ...e, color: sw.bg, borderColor: sw.border, textColor: sw.text }
                            : e,
                        ),
                      }));
                    }}
                    style={{ backgroundColor: sw.bg, borderColor: sw.border }}
                    className="h-5 w-5 cursor-pointer rounded-full border"
                  />
                ))}
              </div>

              {/* Flowchart shape selector */}
              {primarySelected?.type === 'flowchart' && (
                <select
                  value={primarySelected.meta?.shape || 'rounded'}
                  onChange={(e) =>
                    handleUpdateElement(primarySelected.id, {
                      meta: { ...(primarySelected.meta || {}), shape: e.target.value as FlowchartShape },
                    })
                  }
                  className="mr-1 rounded border border-[#6A381F]/20 bg-[#FCFBF6] px-1.5 py-0.5 text-[11px] font-semibold"
                >
                  <option value="rounded">Arredondado</option>
                  <option value="rect">Retângulo</option>
                  <option value="pill">Início/Fim</option>
                  <option value="diamond">Decisão</option>
                  <option value="parallelogram">Entrada/Saída</option>
                </select>
              )}

              {selectedElements.length >= 2 && (
                <>
                  <button type="button" title="Alinhar à esquerda" onClick={() => handleAlign('left')} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                    <AlignStartHorizontal className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button type="button" title="Centralizar horizontalmente" onClick={() => handleAlign('center')} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                    <AlignCenterHorizontal className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button type="button" title="Alinhar à direita" onClick={() => handleAlign('right')} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                    <AlignEndHorizontal className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button type="button" title="Centralizar verticalmente" onClick={() => handleAlign('middle')} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                    <AlignVerticalJustifyCenter className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button type="button" title="Agrupar / Desagrupar (Ctrl+G)" onClick={handleGroupToggle} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                    {selectedElements.every((e) => e.groupId) ? (
                      <Ungroup className="h-3.5 w-3.5 text-[#6A381F]" />
                    ) : (
                      <Group className="h-3.5 w-3.5 text-[#6A381F]" />
                    )}
                  </button>
                </>
              )}

              <button type="button" title="Duplicar (Ctrl+D)" onClick={handleDuplicateSelected} className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]">
                <Copy className="h-3.5 w-3.5 text-[#6A381F]" />
              </button>

              {primarySelected && (
                <>
                  <button
                    type="button"
                    title="Trazer para frente"
                    onClick={() => {
                      const maxZ = activeBoard.elements.reduce((m, e) => Math.max(m, e.zIndex), 1);
                      handleUpdateElement(primarySelected.id, { zIndex: maxZ + 1 });
                    }}
                    className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]"
                  >
                    <Layers className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button
                    type="button"
                    title={primarySelected.locked ? 'Desbloquear' : 'Bloquear posição'}
                    onClick={() => handleUpdateElement(primarySelected.id, { locked: !primarySelected.locked })}
                    className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]"
                  >
                    {primarySelected.locked ? (
                      <Lock className="h-3.5 w-3.5 text-[#6A381F]" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5 text-[#6A381F]" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Comentários"
                    onClick={() => {
                      setBrainOpen(false);
                      setCommentsElementId(primarySelected.id);
                    }}
                    className="cursor-pointer rounded p-1.5 hover:bg-[#F5EFE6]"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-[#6A381F]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConvertTarget({ element: primarySelected })}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#6A381F] px-2 py-1 text-[10px] font-bold text-[#FFFFB3] hover:bg-[#532A16]"
                  >
                    <ArrowRightLeft className="h-3 w-3" />
                    <span>CRM</span>
                  </button>
                </>
              )}

              <button type="button" title="Eliminar" onClick={handleDeleteSelected} className="cursor-pointer rounded p-1.5 text-red-700 hover:bg-red-50">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Contextual Hint when linking */}
          {connectingFrom && (
            <div className="pointer-events-none absolute bottom-14 left-1/2 z-25 -translate-x-1/2 rounded-full bg-[#6A381F] px-4 py-1.5 text-xs font-bold text-[#FFFFB3] shadow-lg">
              Clique noutro elemento para concluir a ligação (Esc para cancelar)
            </div>
          )}

          {/* Drawers */}
          <BoardCommentsDrawer
            open={Boolean(commentsElementId)}
            element={commentElement}
            comments={activeBoard.comments}
            onClose={() => setCommentsElementId(null)}
            onAddComment={(elId, text) => {
              const newComment: BoardComment = {
                id: makeId('cm'),
                elementId: elId,
                authorId: authUser.id,
                authorName: authUser.name || 'Utilizador',
                text,
                resolved: false,
                createdAt: Date.now(),
              };
              mutateActiveBoard((b) => ({ ...b, comments: [...b.comments, newComment] }), false);
              realtimeRef.current?.broadcast({ kind: 'comment:upsert', clientId: sessionClientId, comment: newComment });
            }}
            onToggleResolved={(commentId) => {
              mutateActiveBoard((b) => ({
                ...b,
                comments: b.comments.map((c) => (c.id === commentId ? { ...c, resolved: !c.resolved } : c)),
              }), false);
            }}
            onDeleteComment={(commentId) => {
              mutateActiveBoard((b) => ({
                ...b,
                comments: b.comments.filter((c) => c.id !== commentId),
              }), false);
            }}
          />

          <BoardBrainAssistantDrawer
            open={brainOpen}
            organizationId={organizationId}
            context={templateContext}
            onClose={() => setBrainOpen(false)}
            onApplyResult={handleBrainGenerated}
          />
        </div>
      </div>

      {/* Transient Toast */}
      {toast && (
        <div className="pointer-events-none absolute right-4 bottom-14 z-40 rounded-lg bg-[#6A381F] px-3.5 py-2 text-xs font-bold text-[#FFFFB3] shadow-xl">
          {toast}
        </div>
      )}

      {/* Modals */}
      <BoardManagerModal
        open={managerOpen}
        boards={boards}
        activeBoardId={activeBoard.id}
        currentUserId={authUser.id}
        isAdmin={isAdmin}
        onClose={() => setManagerOpen(false)}
        onSelectBoard={(id) => {
          setActiveBoardId(id);
          setSelectedIds([]);
          setPast([]);
          setFuture([]);
        }}
        onCreateBoard={(title, category) => {
          const created = createEmptyBoard(organizationId, authUser.id, title, category);
          setBoards((prev) => {
            const all = [created, ...prev];
            scheduleSave(created, all);
            return all;
          });
          setActiveBoardId(created.id);
          setSelectedIds([]);
          showNotice(`Quadro "${title}" criado.`);
        }}
        onDuplicateBoard={(source) => {
          const copy: BoardDocument = {
            ...JSON.parse(JSON.stringify(source)) as BoardDocument,
            id: makeId('board'),
            title: `${source.title} (Cópia)`,
            createdBy: authUser.id,
            updatedBy: authUser.id,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          setBoards((prev) => {
            const all = [copy, ...prev];
            scheduleSave(copy, all);
            return all;
          });
          setActiveBoardId(copy.id);
          showNotice('Cópia do quadro criada.');
        }}
        onDeleteBoard={(boardId) => {
          const remaining = boards.filter((b) => b.id !== boardId);
          void deleteBoardDocument({
            boardId,
            organizationId,
            userId: authUser.id,
            mode: persistenceMode,
            allLocalBoards: boards,
          });
          if (remaining.length === 0) {
            const fresh = createEmptyBoard(organizationId, authUser.id, 'Novo Quadro');
            setBoards([fresh]);
            setActiveBoardId(fresh.id);
          } else {
            setBoards(remaining);
            if (activeBoardId === boardId) setActiveBoardId(remaining[0].id);
          }
          showNotice('Quadro eliminado.');
        }}
      />

      <BoardTemplatesModal
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onApplyTemplate={handleApplyTemplate}
      />

      <BoardShareModal
        open={shareOpen}
        board={activeBoard}
        organizationId={organizationId}
        currentUserId={authUser.id}
        persistenceMode={persistenceMode}
        onClose={() => setShareOpen(false)}
        onUpdatePermissions={(visibility: BoardVisibility, sharedUserIds: string[]) => {
          mutateActiveBoard((b) => ({ ...b, visibility, sharedUserIds }), false);
          showNotice('Permissões de partilha guardadas.');
        }}
      />

      <BoardCrmConvertModal
        open={Boolean(convertTarget)}
        element={convertTarget?.element || null}
        kanbanCard={convertTarget?.kanbanCard}
        leads={leads}
        settings={settings}
        organizationId={organizationId}
        userId={authUser.id}
        onClose={() => setConvertTarget(null)}
        onCreateLead={onCreateLead}
        onMarkConverted={(elId, entityType, entityId) => {
          handleUpdateElement(elId, {
            meta: {
              ...(activeBoard.elements.find((e) => e.id === elId)?.meta || {}),
              crmEntityType: entityType,
              crmEntityId: entityId,
              convertedAt: Date.now(),
            },
          });
        }}
      />
    </div>
  );
}
