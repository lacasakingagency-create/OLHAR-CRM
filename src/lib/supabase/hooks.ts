import { useEffect, useRef } from 'react';
import { isRealOrganizationUuid, isSupabaseConfigured, ProductScope } from './client';
import {
  RealtimeChangePayload,
  RealtimeTableName,
  sharedRealtimeManager,
} from './realtime';

interface BaseRealtimeHookOptions {
  organizationId?: string | null;
  productScope?: ProductScope;
  enabled?: boolean;
  onSync: () => void | Promise<void>;
  onEvent?: (payload: RealtimeChangePayload) => void;
}

function useScopedRealtimeTables(
  tables: RealtimeTableName[],
  options: BaseRealtimeHookOptions & { userId?: string; conversationId?: string },
): void {
  const onSyncRef = useRef(options.onSync);
  const onEventRef = useRef(options.onEvent);

  useEffect(() => {
    onSyncRef.current = options.onSync;
    onEventRef.current = options.onEvent;
  }, [options.onSync, options.onEvent]);

  const tablesKey = tables.join(',');
  const enabled = options.enabled ?? true;

  useEffect(() => {
    if (
      !enabled ||
      !isSupabaseConfigured ||
      !isRealOrganizationUuid(options.organizationId)
    ) {
      return;
    }

    const unsubscribe = sharedRealtimeManager.subscribe({
      organizationId: options.organizationId,
      productScope: options.productScope || 'olhar-crm',
      userId: options.userId,
      conversationId: options.conversationId,
      tables: tablesKey.split(',') as RealtimeTableName[],
      onEvent: (payload) => {
        onEventRef.current?.(payload);
        void onSyncRef.current();
      },
      onResync: () => {
        void onSyncRef.current();
      },
    });

    return () => {
      unsubscribe();
    };
  }, [
    enabled,
    options.organizationId,
    options.productScope,
    options.userId,
    options.conversationId,
    tablesKey,
  ]);
}

export function useRealtimeLeads(options: BaseRealtimeHookOptions): void {
  useScopedRealtimeTables(
    ['leads', 'lead_events', 'client_contacts', 'clients', 'activities', 'appointments', 'crm_settings'],
    options,
  );
}

export function useRealtimeNotifications(
  options: BaseRealtimeHookOptions & { userId?: string },
): void {
  useScopedRealtimeTables(['notifications'], options);
}

export function useRealtimeConversations(options: BaseRealtimeHookOptions): void {
  useScopedRealtimeTables(
    ['communication_conversations', 'communication_handoffs', 'ai_conversations'],
    options,
  );
}

export function useRealtimeMessages(
  options: BaseRealtimeHookOptions & { conversationId?: string },
): void {
  useScopedRealtimeTables(
    ['communication_messages', 'ai_messages'],
    options,
  );
}

export function useRealtimeCalls(options: BaseRealtimeHookOptions): void {
  useScopedRealtimeTables(['communication_calls'], options);
}

export function useRealtimeAgents(options: BaseRealtimeHookOptions): void {
  useScopedRealtimeTables(['ai_agents', 'ai_agent_runs'], options);
}

export function useRealtimeAutomationRuns(options: BaseRealtimeHookOptions): void {
  useScopedRealtimeTables(['automation_runs', 'autonomous_missions'], options);
}
