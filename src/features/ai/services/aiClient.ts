import { supabase } from '../../../lib/supabase';
import {
  AgentId,
  AgentWithRuntime,
  AiAuditLog,
  AiConversation,
  AiExecutionPolicy,
  AiMessage,
  ChatRequestPayload,
  ChatResponsePayload,
  IsolatedLeadRecord,
  IsolatedOrgContext,
  ProviderOrigin,
  SyncContextPayload,
} from '../types/ai';

export interface AiContextResponse {
  authMode?: 'live-workspace' | 'supabase-auth' | 'isolated-test';
  supabaseServerConfigured?: boolean;
  availableContexts: IsolatedOrgContext[];
  activeContext: IsolatedOrgContext;
  policy: AiExecutionPolicy;
  leads: IsolatedLeadRecord[];
  inngestSpecs: {
    id: string;
    eventName: string;
    retries: number;
    description: string;
  }[];
  supabaseReadyTables: string[];
}

export interface AiAgentsResponse {
  agents: AgentWithRuntime[];
  providerOrigin: ProviderOrigin | 'unavailable';
}

export interface AiConversationsResponse {
  conversations: AiConversation[];
  activeConversation: AiConversation | null;
  messages: AiMessage[];
}

async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    } catch {
      // Sem sessão Supabase ativa
    }
  }
  return headers;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      (data as { error?: string })?.error ||
      `Erro HTTP ${res.status} ao comunicar com Abizmar AI.`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchAiAgents(): Promise<AiAgentsResponse> {
  const res = await fetch('/api/ai/agents', {
    headers: await buildAuthHeaders(),
  });
  return parseJsonOrThrow<AiAgentsResponse>(res);
}

export async function fetchAiContext(
  organizationId?: string,
  userId?: string,
): Promise<AiContextResponse> {
  const qs = new URLSearchParams();
  if (organizationId) qs.set('organizationId', organizationId);
  if (userId) qs.set('userId', userId);
  const query = qs.toString();
  const res = await fetch(`/api/ai/context${query ? `?${query}` : ''}`, {
    headers: await buildAuthHeaders(),
  });
  return parseJsonOrThrow<AiContextResponse>(res);
}

export async function syncAiPlatformSnapshot(
  payload: SyncContextPayload,
): Promise<{
  ok: boolean;
  syncedAt: number;
  organizationId: string;
  supabaseServerConfigured: boolean;
  leadCount: number;
}> {
  const res = await fetch('/api/ai/sync', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function fetchAiConversations(params: {
  organizationId: string;
  userId: string;
  conversationId?: string;
}): Promise<AiConversationsResponse> {
  const qs = new URLSearchParams({
    organizationId: params.organizationId,
    userId: params.userId,
  });
  if (params.conversationId) {
    qs.set('conversationId', params.conversationId);
  }
  const res = await fetch(`/api/ai/conversations?${qs.toString()}`, {
    headers: await buildAuthHeaders(),
  });
  return parseJsonOrThrow<AiConversationsResponse>(res);
}

export async function fetchAiAuditLogs(params: {
  organizationId: string;
  userId: string;
}): Promise<{ logs: AiAuditLog[] }> {
  const qs = new URLSearchParams({
    organizationId: params.organizationId,
    userId: params.userId,
  });
  const res = await fetch(`/api/ai/audit?${qs.toString()}`, {
    headers: await buildAuthHeaders(),
  });
  return parseJsonOrThrow<{ logs: AiAuditLog[] }>(res);
}

export async function sendAiChatMessage(
  payload: ChatRequestPayload,
  signal?: AbortSignal,
): Promise<ChatResponsePayload> {
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(payload),
    signal,
  });
  return parseJsonOrThrow<ChatResponsePayload>(res);
}

export async function transcribeAiAudio(params: {
  organizationId: string;
  userId: string;
  audioBase64: string;
  mimeType: string;
  language?: string;
}): Promise<{ text: string; model: string; providerOrigin: 'openai' | 'gemini' }> {
  const res = await fetch('/api/ai/transcribe', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<{
    text: string;
    model: string;
    providerOrigin: 'openai' | 'gemini';
  }>(res);
}

export async function speakAiTextServer(params: {
  organizationId: string;
  userId: string;
  text: string;
  voice?: 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer';
  language?: string;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  model: string;
  providerOrigin: 'openai' | 'gemini';
}> {
  const res = await fetch('/api/ai/speak', {
    method: 'POST',
    headers: await buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<{
    audioBase64: string;
    mimeType: string;
    model: string;
    providerOrigin: 'openai' | 'gemini';
  }>(res);
}

export function getAgentDisplayLabel(
  agents: AgentWithRuntime[],
  id: AgentId,
): string {
  return agents.find((a) => a.id === id)?.name || id;
}
