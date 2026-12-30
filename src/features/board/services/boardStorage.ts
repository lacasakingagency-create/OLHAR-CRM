import { RealtimeChannel } from '@supabase/supabase-js';
import {
  isRealOrganizationUuid,
  isSupabaseConfigured,
  supabase,
} from '../../../lib/supabase';
import type {
  BoardDocument,
  BoardPresenceUser,
  BoardRealtimeEvent,
} from '../types/board';

export type BoardPersistenceMode = 'supabase' | 'local';

const LOCAL_KEY_PREFIX = 'abizmar_boards_v1';

function getLocalStorageKey(organizationId: string, userId: string): string {
  return `${LOCAL_KEY_PREFIX}:${organizationId || 'default'}:${userId || 'anon'}`;
}

function readLocalBoards(organizationId: string, userId: string): BoardDocument[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getLocalStorageKey(organizationId, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BoardDocument[]) : [];
  } catch {
    return [];
  }
}

function writeLocalBoards(
  organizationId: string,
  userId: string,
  boards: BoardDocument[],
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getLocalStorageKey(organizationId, userId),
      JSON.stringify(boards),
    );
  } catch {
    // ignore storage quota errors
  }
}

function rowToBoard(row: Record<string, unknown>): BoardDocument {
  const createdMs = row.created_at ? new Date(String(row.created_at)).getTime() : Date.now();
  const updatedMs = row.updated_at ? new Date(String(row.updated_at)).getTime() : createdMs;
  const vp = (row.viewport_json && typeof row.viewport_json === 'object'
    ? row.viewport_json
    : { x: 80, y: 80, zoom: 0.9 }) as { x?: number; y?: number; zoom?: number };

  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    title: String(row.title || 'Quadro sem título'),
    description: String(row.description || ''),
    category: (row.category as BoardDocument['category']) || 'Estratégia',
    visibility: (row.visibility as BoardDocument['visibility']) || 'organization',
    sharedUserIds: Array.isArray(row.shared_user_ids)
      ? row.shared_user_ids.map((x) => String(x))
      : [],
    elements: Array.isArray(row.elements_json) ? (row.elements_json as BoardDocument['elements']) : [],
    connectors: Array.isArray(row.connectors_json) ? (row.connectors_json as BoardDocument['connectors']) : [],
    comments: Array.isArray(row.comments_json) ? (row.comments_json as BoardDocument['comments']) : [],
    viewport: {
      x: typeof vp.x === 'number' ? vp.x : 80,
      y: typeof vp.y === 'number' ? vp.y : 80,
      zoom: typeof vp.zoom === 'number' ? vp.zoom : 0.9,
    },
    version: Number(row.version || 1),
    createdBy: String(row.created_by || ''),
    updatedBy: String(row.updated_by || ''),
    createdAt: Number.isFinite(createdMs) ? createdMs : Date.now(),
    updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
  };
}

function isMissingBoardsTable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /abizmar_boards|does not exist|schema cache/i.test(err.message || '')
  );
}

export async function loadBoardsForWorkspace(params: {
  organizationId: string;
  userId: string;
}): Promise<{
  boards: BoardDocument[];
  mode: BoardPersistenceMode;
  warning?: string;
}> {
  if (!supabase || !isSupabaseConfigured || !isRealOrganizationUuid(params.organizationId)) {
    return {
      boards: readLocalBoards(params.organizationId, params.userId),
      mode: 'local',
      warning: 'Modo local ativo (sem sessão Supabase / organização UUID ativa).',
    };
  }

  try {
    const { data, error } = await supabase
      .from('abizmar_boards')
      .select('*')
      .eq('organization_id', params.organizationId)
      .order('updated_at', { ascending: false });

    if (error) {
      if (isMissingBoardsTable(error)) {
        return {
          boards: readLocalBoards(params.organizationId, params.userId),
          mode: 'local',
          warning:
            'Execute a migration 0012_abizmar_boards.sql no Supabase para ativar sincronização multi-utilizador em tempo real.',
        };
      }
      return {
        boards: readLocalBoards(params.organizationId, params.userId),
        mode: 'local',
        warning: `Fallback local temporário: ${error.message}`,
      };
    }

    const boards = (data || []).map((row) => rowToBoard(row as Record<string, unknown>));
    writeLocalBoards(params.organizationId, params.userId, boards);
    return { boards, mode: 'supabase' };
  } catch (err) {
    return {
      boards: readLocalBoards(params.organizationId, params.userId),
      mode: 'local',
      warning: err instanceof Error ? err.message : 'Erro ao consultar quadros no Supabase.',
    };
  }
}

export async function saveBoardDocument(params: {
  board: BoardDocument;
  userId: string;
  mode: BoardPersistenceMode;
  allLocalBoards: BoardDocument[];
}): Promise<{ ok: boolean; board: BoardDocument; mode: BoardPersistenceMode; error?: string }> {
  const nextLocal = [
    params.board,
    ...params.allLocalBoards.filter((b) => b.id !== params.board.id),
  ];
  writeLocalBoards(params.board.organizationId, params.userId, nextLocal);

  if (
    params.mode !== 'supabase' ||
    !supabase ||
    !isSupabaseConfigured ||
    !isRealOrganizationUuid(params.board.organizationId)
  ) {
    return { ok: true, board: params.board, mode: 'local' };
  }

  try {
    const payload = {
      id: params.board.id,
      organization_id: params.board.organizationId,
      title: params.board.title,
      description: params.board.description,
      category: params.board.category,
      visibility: params.board.visibility,
      shared_user_ids: params.board.sharedUserIds,
      elements_json: params.board.elements,
      connectors_json: params.board.connectors,
      comments_json: params.board.comments,
      viewport_json: params.board.viewport,
      updated_by: params.userId,
      created_by: params.board.createdBy || params.userId,
    };

    const { data, error } = await supabase
      .from('abizmar_boards')
      .upsert(payload, { onConflict: 'id' })
      .select()
      .single();

    if (error) {
      if (isMissingBoardsTable(error)) {
        return { ok: true, board: params.board, mode: 'local', error: error.message };
      }
      return { ok: false, board: params.board, mode: 'supabase', error: error.message };
    }

    return {
      ok: true,
      board: rowToBoard(data as Record<string, unknown>),
      mode: 'supabase',
    };
  } catch (err) {
    return {
      ok: false,
      board: params.board,
      mode: params.mode,
      error: err instanceof Error ? err.message : 'Erro ao guardar quadro.',
    };
  }
}

export async function deleteBoardDocument(params: {
  boardId: string;
  organizationId: string;
  userId: string;
  mode: BoardPersistenceMode;
  allLocalBoards: BoardDocument[];
}): Promise<{ ok: boolean; error?: string }> {
  writeLocalBoards(
    params.organizationId,
    params.userId,
    params.allLocalBoards.filter((b) => b.id !== params.boardId),
  );

  if (
    params.mode !== 'supabase' ||
    !supabase ||
    !isSupabaseConfigured ||
    !isRealOrganizationUuid(params.organizationId)
  ) {
    return { ok: true };
  }

  const { error } = await supabase
    .from('abizmar_boards')
    .delete()
    .eq('id', params.boardId)
    .eq('organization_id', params.organizationId);

  if (error && !isMissingBoardsTable(error)) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export interface BoardRealtimeHandle {
  broadcast: (event: BoardRealtimeEvent) => void;
  trackPresence: (presence: BoardPresenceUser) => void;
  dispose: () => void;
}

export function subscribeBoardCollaboration(params: {
  organizationId: string;
  boardId: string;
  clientId: string;
  currentUser: BoardPresenceUser;
  onRemoteEvent: (event: BoardRealtimeEvent) => void;
  onPresenceChange: (users: BoardPresenceUser[]) => void;
  onStatusChange?: (status: string) => void;
}): BoardRealtimeHandle {
  if (!supabase || !isSupabaseConfigured || !isRealOrganizationUuid(params.organizationId)) {
    return {
      broadcast: () => undefined,
      trackPresence: () => undefined,
      dispose: () => undefined,
    };
  }

  const channelName = `abizmar-board:${params.organizationId}:${params.boardId}`;
  const channel: RealtimeChannel = supabase.channel(channelName, {
    config: {
      broadcast: { self: false },
      presence: { key: params.clientId },
    },
  });

  channel
    .on('broadcast', { event: 'board_delta' }, ({ payload }) => {
      if (!payload || typeof payload !== 'object') return;
      const evt = payload as BoardRealtimeEvent;
      if (evt.clientId === params.clientId) return;
      params.onRemoteEvent(evt);
    })
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<BoardPresenceUser>();
      const users: BoardPresenceUser[] = [];
      for (const [key, list] of Object.entries(state)) {
        if (key === params.clientId) continue;
        const latest = Array.isArray(list) ? list[list.length - 1] : null;
        if (latest && latest.userId) {
          users.push(latest);
        }
      }
      params.onPresenceChange(users);
    })
    .subscribe(async (status) => {
      params.onStatusChange?.(status);
      if (status === 'SUBSCRIBED') {
        await channel.track(params.currentUser);
      }
    });

  return {
    broadcast: (event: BoardRealtimeEvent) => {
      void channel.send({
        type: 'broadcast',
        event: 'board_delta',
        payload: event,
      });
    },
    trackPresence: (presence: BoardPresenceUser) => {
      void channel.track(presence);
    },
    dispose: () => {
      void supabase?.removeChannel(channel);
    },
  };
}
