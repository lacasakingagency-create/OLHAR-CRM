# Auditoria de Segurança e Matriz RLS — OLHAR CRM / RedeAula CRM

## 1. Resumo das Vulnerabilidades Iniciais Encontradas

Durante a auditoria integral do código e das migrations anteriores (`0001`–`0008`), foram identificadas as seguintes vulnerabilidades e lacunas:

1. **Persistência paralela e fallback de autenticação em `localStorage`**:
   - `AuthScreen.tsx` mantinha uma base de contas local (`olhar_crm_accounts_v1`) quando variáveis Supabase faltavam.
   - `App.tsx` mantinha fallbacks para `localStorage` em leads, configurações e sessão, podendo mascarar falhas de escrita ou ausência de PostgreSQL.
2. **Escrita privilegiada dependente de cliente de utilizador / RLS permissiva**:
   - Tabelas críticas de execução e auditoria (`ai_agent_runs`, `ai_audit_logs`, `communication_messages`, `communication_calls`, `communication_usage`, `communication_audit_logs`, `automation_runs`) precisavam de segregação explícita para impedir que um utilizador manipule custos, estados de entrega ou trilhos de auditoria diretamente pelo browser.
3. **Webhooks Twilio parciais na validação de assinatura**:
   - `handleVoiceGatherTurn` (`?hook=voice-turn`) e `handleVoiceStatusCallback` (`?hook=voice-status`) não impunham validação obrigatória de `X-Twilio-Signature` como os endpoints iniciais.
4. **Integridade referencial entre tenants, produtos e agentes**:
   - `ai_agent_runs` e `ai_audit_logs` guardavam apenas o slug de texto do agente sem vínculo relacional UUID (`agent_uuid`) a `public.ai_agents`.
   - Faltavam triggers de consistência multi-tenant/produto em joins de CRM e Comunicação (`clients`/`leads`/`activities`/`appointments` e `communication_*`).
5. **Convites e segredos de integrações**:
   - `accept_organization_invitation` lançava `RAISE EXCEPTION` em convites expirados, provocando rollback da atualização `status = 'expired'`.
   - `integrations.config` não tinha bloqueio em base de dados contra segredos em texto plano.
6. **Ausência de publicação Realtime explícita e proteção de escopo**:
   - Faltava a migration de publicação `supabase_realtime` (`REPLICA IDENTITY FULL`) e um gestor central de subscrições com deduplicação e filtro duplo `(organization_id, product_scope)`.

---

## 2. Correções Aplicadas

- **Fonte única de verdade PostgreSQL**: Removida toda a persistência/autenticação fake em `localStorage` em `AuthScreen.tsx` e `App.tsx`; falhas de escrita exibem erro explícito no UI e falham com transparência; ausência de config Supabase bloqueia a entrada com ecrã explicativo de configuração.
- **Cliente administrativo estritamente server-side**: Criado `src/server/auth/supabaseAdmin.ts` com guarda `typeof window !== 'undefined'`. O cliente `service_role` só é usado no servidor após verificação de JWT + membro + RBAC ou após validação criptográfica de assinatura Twilio.
- **Validação `X-Twilio-Signature` em 100% dos webhooks**: Aplicada em `whatsapp`, `voice`, `voice-turn` e `voice-status`, preservando o bypass interno apenas para o bridge WebSocket já autenticado (`internalTrusted: true`).
- **Migrations `0001`–`0009` endurecidas**:
  - `create_organization_invitation` armazena exclusivamente SHA-256 (`token_hash`); `accept_organization_invitation` retorna `jsonb` permitindo persistir `status = 'expired'` sem rollback.
  - `integrations` bloqueia via trigger qualquer chave sensível em `config` (Vault-only).
  - `ai_agent_runs` e `ai_audit_logs` incluem `agent_uuid` + `product_scope` validados contra `ai_agents` e `ai_conversations`.
  - Triggers `enforce_crm_same_org`, `enforce_ai_scope_integrity`, `enforce_automation_run_scope` e `enforce_comm_scope_integrity` bloqueiam referências cross-tenant e cross-product diretamente no PostgreSQL.
  - `0008` remove dinamicamente políticas herdadas nas 35 tabelas e instala políticas RLS baseadas em `auth.uid()` + `role_permissions`.

---

## 3. Matriz RLS e RBAC por Tabela (Migration `0008`)

| Categoria | Tabelas | `SELECT` (Browser) | `INSERT / UPDATE / DELETE` (Browser) | Escrita Server-Side (`service_role`) |
| :--- | :--- | :--- | :--- | :--- |
| Identidade | `profiles` | Próprio ou colega ativo da mesma org | `UPDATE` apenas próprio perfil | Trigger `handle_new_auth_user` |
| Permissões | `role_permissions` | Utilizador autenticado | Bloqueado | Apenas migrations |
| Tenant & Equipa | `organizations`, `organization_members`, `organization_invitations` | Membros ativos (`invitations`: apenas `members.manage`) | `owner`/`admin` com `members.manage` (sem apagar `owner`) | RPCs `SECURITY DEFINER` |
| CRM Core | `clients`, `leads`, `client_contacts`, `lead_events`, `activities`, `appointments` | `crm.read` (`owner`, `admin`, `manager`, `agent`, `viewer`) | `crm.write` (`owner`, `admin`, `manager`, `agent`; **negado a `viewer`**) | Permitido |
| Definições CRM | `crm_settings` | Membros ativos da org | `crm.write` (`DELETE` apenas `owner`/`admin`) | Permitido |
| OLHAR AI Config | `ai_agents`, `ai_agent_assignments` | Membros ativos | `ai.manage` (`owner`, `admin`, `manager`) | Seed / backend |
| Políticas AI | `ai_execution_policies` | Membros ativos | **Exclusivamente `owner` / `admin`** | Backend |
| Conversas AI | `ai_conversations`, `ai_messages` | Dono da conversa ou `owner`/`admin` | `ai.use` na própria conversa | Backend |
| Execuções & Auditoria AI | `ai_agent_runs`, `ai_audit_logs` | Dono ou permissão `audit.read` | **BLOQUEADO** (somente leitura) | **Exclusivo backend após JWT + Orquestrador** |
| Integrações | `integrations` | `integrations.manage` (`owner`, `admin`) | `integrations.manage` + trigger bloqueia segredos em `config` | Backend / Vault |
| Notificações | `notifications` | Apenas próprias (`user_id = auth.uid()`) | `UPDATE`/`DELETE` próprios (`INSERT` bloqueado no browser) | Backend / triggers |
| Automações | `automation_workflows` | Membros ativos | `ai.manage` | Backend |
| Execuções Automação | `automation_runs` | Membros ativos | **BLOQUEADO** (somente leitura) | **Exclusivo backend** |
| Comunicação Config | `communication_channels`, `communication_templates`, `autonomous_missions` | Membros ativos | `ai.manage` | Backend |
| Consentimentos & Inbox | `communication_consents`, `communication_assignments` | `crm.read` | `crm.write` | Backend / webhook opt-out |
| Conversas & Handoffs | `communication_conversations`, `communication_handoffs` | `crm.read` | `UPDATE` apenas (`crm.write`) | `INSERT` exclusivo backend/webhooks |
| Tráfego, Custos & Logs | `communication_messages`, `communication_calls`, `communication_usage`, `communication_audit_logs`, `security_audit_logs` | `crm.read` / `ai.use` / `audit.read` | **BLOQUEADO** (somente leitura e imutabilidade) | **Exclusivo backend / webhooks assinados / triggers** |

---

## 4. Controlo de Segurança em Runtime e Realtime

- **Realtime**: Canais filtrados por `organization_id=eq.<uuid>` e validados novamente no cliente via `isPayloadAuthorizedForScope(payload, organizationId, productScope)`. No logout (`clearSession`), `sharedRealtimeManager.unsubscribeAll()` encerra todas as subscrições imediatamente.
- **Proteção contra vazamento de chaves**: `supabaseAdmin.ts` lança erro imediato se importado/invocado num runtime com `window` definido. Os erros retornados pelas rotas AI/Comunicação higienizam tokens e chaves antes de responder ao cliente.

---

## 5. Validações Remotas Pendentes (Obrigatórias antes do Go-Live)

- Aplicar `0001`–`0009` no Supabase Staging e executar testes de penetração RLS com dois utilizadores reais de organizações diferentes.
- Confirmar no Supabase Dashboard que não existem políticas permissivas residuais (`USING (true)`) em nenhuma tabela `public.*`.
- Testar entrega real de webhook Twilio assinado apontado para `APP_URL` em Staging.
