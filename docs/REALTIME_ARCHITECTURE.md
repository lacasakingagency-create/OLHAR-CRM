# Arquitetura Supabase Realtime — OLHAR CRM / RedeAula CRM

## 1. Visão Geral

A sincronização em tempo real do OLHAR CRM, dos 9 agentes OLHAR AI e da Central de Comunicação Multicanal assenta na publicação `supabase_realtime` do PostgreSQL (configurada pela Migration `0009`) e num gestor central tipado no frontend (`src/lib/supabase/realtime.ts` e `src/lib/supabase/hooks.ts`).

---

## 2. Tabelas Publicadas na `supabase_realtime`

A Migration `0009_supabase_realtime_publication.sql` define `REPLICA IDENTITY FULL` (necessário para que eventos `UPDATE` e `DELETE` transportem `organization_id` e `product_scope` ao motor RLS do Realtime) e regista de forma idempotente as seguintes **18 tabelas**:

1. **CRM Core**: `leads`, `lead_events`, `client_contacts`, `crm_settings`, `clients`, `activities`, `appointments`
2. **Notificações**: `notifications`
3. **OLHAR AI**: `ai_agents`, `ai_conversations`, `ai_messages`, `ai_agent_runs`
4. **Automações**: `automation_runs`, `autonomous_missions`
5. **Comunicação Multicanal**: `communication_conversations`, `communication_messages`, `communication_calls`, `communication_handoffs`

Tabelas sensíveis ou imutáveis de auditoria (`integrations`, `security_audit_logs`, `ai_audit_logs`, `communication_audit_logs`, `organization_invitations`) **não** são expostas em broadcasts Realtime para minimizar superfície de fuga.

---

## 3. Convenção de Nomes de Canais e Filtros

Cada subscrição criada por `RealtimeSubscriptionManager.subscribe(...)` gera um nome determinístico isolado por tenant, produto e conversa:

```text
olhar-rt-<organizationId>-<productScope>[-<conversationId>]-<table1_table2_...>
```

- **Filtro no servidor Postgres Changes**:
  - Por padrão: `organization_id=eq.<organizationId>`
  - Para mensagens em conversa ativa (`ai_messages` / `communication_messages` com `conversationId`): `conversation_id=eq.<conversationId>`
- **Validação dupla no cliente (`isPayloadAuthorizedForScope`)**:
  - Mesmo após a filtragem RLS do servidor Realtime, todo payload (`new` ou `old`) é verificado contra:
    1. `record.organization_id === expectedOrganizationId`
    2. `record.product_scope === expectedProductScope` (quando presente no registo), garantindo separação estrita entre **`olhar-crm`** e **`redeaula-crm`**.
  - Para `notifications`, confirma também `record.user_id === params.userId`.

---

## 4. Deduplicação, Reconexão e Resync Automático

- **Deduplicação (janela de 15 segundos)**:
  - `buildRealtimeDedupKey` gera `<tableName>:<eventType>:<recordId>:<updated_at || commitTimestamp>`.
  - Um cache LRU limitado a 1000 entradas descarta eventos idênticos dentro de 15s (evitando duplicação em retries de socket ou reconexões).
- **Reconexão e Resync (`onResync`)**:
  - Ao receber `CHANNEL_ERROR`, `TIMED_OUT` ou `CLOSED`, agenda resynchronização completa após 1500ms.
  - Ao restabelecer estado `SUBSCRIBED` após reconexão (`hasConnectedOnce === true`), invoca `onResync()` imediatamente para recuperar qualquer evento perdido durante a queda de rede.

---

## 5. Hooks React e Limpeza de Sessão

Hooks disponíveis em `src/lib/supabase/hooks.ts`:

- `useRealtimeLeads` — `leads`, `lead_events`, `client_contacts`, `clients`, `activities`, `appointments`, `crm_settings` (ligado em `App.tsx`)
- `useRealtimeNotifications` — `notifications` filtrado por `userId` (ligado em `App.tsx`)
- `useRealtimeConversations` — `communication_conversations`, `communication_handoffs`, `ai_conversations` (ligado em `AiWorkspace.tsx` e `CommunicationCenter.tsx`)
- `useRealtimeMessages` — `communication_messages`, `ai_messages` filtrado por `conversationId` ativo (ligado em `AiWorkspace.tsx` e `CommunicationCenter.tsx`)
- `useRealtimeCalls` — `communication_calls` (ligado em `CommunicationCenter.tsx`)
- `useRealtimeAgents` — `ai_agents`, `ai_agent_runs` (ligado em `AiWorkspace.tsx`)
- `useRealtimeAutomationRuns` — `automation_runs`, `autonomous_missions` (ligado em `CommunicationCenter.tsx`)

### Ciclo de Vida e Logout
- Ao desmontar qualquer componente ou alterar `organizationId`/`productScope`, o `useEffect` chama a função `unsubscribe()` devolvida pelo manager (que executa `client.removeChannel(channel)`).
- No término de sessão (`clearSession()` em `App.tsx`), `sharedRealtimeManager.unsubscribeAll()` remove todos os canais ativos de imediato para impedir fugas entre utilizadores ou organizações no mesmo navegador.
