import { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { isRealOrganizationUuid, isSupabaseConfigured, ProductScope, supabase } from './client';

export type RealtimeTableName =
  | 'leads'
  | 'lead_events'
  | 'client_contacts'
  | 'crm_settings'
  | 'clients'
  | 'activities'
  | 'appointments'
  | 'notifications'
  | 'ai_agents'
  | 'ai_conversations'
  | 'ai_messages'
  | 'ai_agent_runs'
  | 'automation_runs'
  | 'communication_conversations'
  | 'communication_messages'
  | 'communication_calls'
  | 'communication_handoffs'
  | 'autonomous_missions';

export type RealtimeEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface RealtimeChangePayload<T = Record<string, unknown>> {
  table: RealtimeTableName;
  eventType: RealtimeEventType;
  new: T | null;
  old: T | null;
  commitTimestamp?: string;
}

export interface ScopedSubscriptionParams {
  organizationId: string;
  productScope?: ProductScope;
  tables: RealtimeTableName[];
  userId?: string;
  conversationId?: string;
  onEvent: (payload: RealtimeChangePayload) => void;
  onResync?: () => void;
  onStatusChange?: (status: string) => void;
  client?: SupabaseClient | null;
}

/**
 * Avalia se um evento Realtime pertence exatamente ao tenant e productScope ativos,
 * bloqueando qualquer fuga caso um broadcast seja entregue fora do contexto atual.
 */
export function isPayloadAuthorizedForScope(
  payload: RealtimeChangePayload,
  expectedOrganizationId: string,
  expectedProductScope?: ProductScope,
): boolean {
  const record = payload.new || payload.old;
  if (!record) return false;

  const recOrg = record.organization_id;
  if (typeof recOrg === 'string' && recOrg !== expectedOrganizationId) {
    return false;
  }

  if (expectedProductScope && typeof record.product_scope === 'string') {
    if (record.product_scope !== expectedProductScope) {
      return false;
    }
  }

  return true;
}

/**
 * Gera chave de deduplicação para evitar processamento duplicado em reconexões ou retries.
 */
export function buildRealtimeDedupKey(payload: RealtimeChangePayload): string {
  const record = payload.new || payload.old || {};
  const recordId =
    typeof record.id === 'string' || typeof record.id === 'number'
      ? String(record.id)
      : 'no-id';
  const updatedMarker =
    typeof record.updated_at === 'string' || typeof record.updated_at === 'number'
      ? String(record.updated_at)
      : payload.commitTimestamp || '';
  return `${payload.table}:${payload.eventType}:${recordId}:${updatedMarker}`;
}

export class RealtimeSubscriptionManager {
  private readonly seenKeys = new Map<string, number>();
  private readonly maxDedupEntries = 1000;
  private activeChannels = new Map<
    string,
    { client: SupabaseClient; channel: RealtimeChannel; cleanup: () => void }
  >();

  private isDuplicate(key: string, now = Date.now()): boolean {
    const prev = this.seenKeys.get(key);
    if (prev && now - prev < 15_000) {
      return true;
    }
    this.seenKeys.set(key, now);
    if (this.seenKeys.size > this.maxDedupEntries) {
      const firstKey = this.seenKeys.keys().next().value;
      if (firstKey) this.seenKeys.delete(firstKey);
    }
    return false;
  }

  subscribe(params: ScopedSubscriptionParams): () => void {
    const client = params.client || supabase;
    if (!client || (!params.client && !isSupabaseConfigured)) {
      return () => undefined;
    }
    if (!isRealOrganizationUuid(params.organizationId) && !params.client) {
      return () => undefined;
    }

    const scopeSuffix = params.productScope || 'all';
    const convSuffix = params.conversationId ? `-${params.conversationId}` : '';
    const channelName = `olhar-rt-${params.organizationId}-${scopeSuffix}${convSuffix}-${params.tables.join('_')}`;

    const prev = this.activeChannels.get(channelName);
    if (prev) {
      prev.cleanup();
    }

    let disposed = false;
    let resyncTimer: ReturnType<typeof setTimeout> | null = null;
    let hasConnectedOnce = false;

    const channel = client.channel(channelName);

    for (const table of params.tables) {
      let filter = `organization_id=eq.${params.organizationId}`;
      if (params.conversationId && (table === 'ai_messages' || table === 'communication_messages')) {
        filter = `conversation_id=eq.${params.conversationId}`;
      }

      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table,
          filter,
        },
        (raw: {
          eventType?: RealtimeEventType;
          new?: Record<string, unknown>;
          old?: Record<string, unknown>;
          commit_timestamp?: string;
        }) => {
          if (disposed) return;
          const eventPayload: RealtimeChangePayload = {
            table,
            eventType: raw.eventType || 'UPDATE',
            new: raw.new && Object.keys(raw.new).length > 0 ? raw.new : null,
            old: raw.old && Object.keys(raw.old).length > 0 ? raw.old : null,
            commitTimestamp: raw.commit_timestamp,
          };

          if (
            !isPayloadAuthorizedForScope(
              eventPayload,
              params.organizationId,
              params.productScope,
            )
          ) {
            return;
          }

          const record = eventPayload.new || eventPayload.old;
          if (
            params.userId &&
            table === 'notifications' &&
            record?.user_id &&
            record.user_id !== params.userId
          ) {
            return;
          }

          const dedupKey = buildRealtimeDedupKey(eventPayload);
          if (this.isDuplicate(dedupKey)) {
            return;
          }

          params.onEvent(eventPayload);
        },
      );
    }

    channel.subscribe((status: string) => {
      if (disposed) return;
      params.onStatusChange?.(status);

      if (status === 'SUBSCRIBED') {
        if (hasConnectedOnce && params.onResync) {
          params.onResync();
        }
        hasConnectedOnce = true;
      } else if (
        status === 'CHANNEL_ERROR' ||
        status === 'TIMED_OUT' ||
        status === 'CLOSED'
      ) {
        if (params.onResync) {
          if (resyncTimer) clearTimeout(resyncTimer);
          resyncTimer = setTimeout(() => {
            if (!disposed) params.onResync?.();
          }, 1500);
        }
      }
    });

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      if (resyncTimer) {
        clearTimeout(resyncTimer);
        resyncTimer = null;
      }
      this.activeChannels.delete(channelName);
      void client.removeChannel(channel);
    };

    this.activeChannels.set(channelName, { client, channel, cleanup });
    return cleanup;
  }

  unsubscribeAll(): void {
    const entries = Array.from(this.activeChannels.values());
    for (const entry of entries) {
      entry.cleanup();
    }
    this.activeChannels.clear();
  }

  getActiveChannelCount(): number {
    return this.activeChannels.size;
  }
}

export const sharedRealtimeManager = new RealtimeSubscriptionManager();

export function subscribeToSupabaseCrm(
  userId: string,
  onRemoteChange: () => void,
  organizationId?: string | null,
  productScope: ProductScope = 'olhar-crm',
  clientOverride?: SupabaseClient | null,
): () => void {
  if (!organizationId || (!clientOverride && !isSupabaseConfigured)) {
    return () => undefined;
  }
  if (!isRealOrganizationUuid(organizationId) && !clientOverride) {
    return () => undefined;
  }

  return sharedRealtimeManager.subscribe({
    organizationId,
    productScope,
    userId,
    client: clientOverride,
    tables: [
      'leads',
      'lead_events',
      'client_contacts',
      'crm_settings',
      'clients',
      'activities',
      'appointments',
    ],
    onEvent: () => onRemoteChange(),
    onResync: onRemoteChange,
  });
}
