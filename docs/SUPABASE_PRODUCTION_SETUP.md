# Guia de Preparação e Configuração do Supabase para Produção — OLHAR CRM

> **Nota de estado:** Todas as migrations `0001` a `0010` foram revistas e validadas localmente. Nenhuma query SQL foi executada automaticamente contra projetos Supabase remotos. As etapas abaixo devem ser executadas e validadas manualmente no **novo projeto Supabase exclusivo do OLHAR CRM** (Staging antes de Produção).

---

## 1. Ordem Obrigatória das Migrations SQL (`0001` a `0010`)

Execute as migrations no diretório `supabase/migrations/` exatamente pela ordem numérica crescente:

1. `0001_core_extensions_and_profiles.sql` — Extensões (`pgcrypto`, `citext`, `pg_trgm`), `public.profiles`, `set_updated_at()`, trigger `handle_new_auth_user()` após registo em `auth.users`.
2. `0002_organizations_roles_members_invites.sql` — `public.organizations`, matriz `public.role_permissions`, `public.organization_members`, `public.organization_invitations` (com `token_hash` SHA-256), funções `SECURITY DEFINER` (`is_active_org_member`, `is_org_admin_or_owner`, `has_org_permission`, `create_organization_with_owner`, `create_organization_invitation`, `accept_organization_invitation`).
3. `0003_crm_clients_leads_pipeline_settings.sql` — `public.clients`, `public.leads`, `public.client_contacts`, `public.crm_settings`, `public.lead_events`.
4. `0004_crm_activities_tasks_appointments.sql` — `public.activities`, `public.appointments`.
5. `0005_olhar_ai_agents_conversations_policies_audit.sql` — `public.ai_agents` (9 agentes canónicos), `public.ai_agent_assignments`, `public.ai_execution_policies`, `public.ai_conversations`, `public.ai_messages`, `public.ai_agent_runs` (com `agent_uuid`), `public.ai_audit_logs` + triggers de integridade multi-tenant.
6. `0006_integrations_notifications_automations.sql` — `public.integrations` (Vault-only sem segredos em `config`), `public.notifications`, `public.automation_workflows`, `public.automation_runs` (com `idempotency_key`, tentativas e `next_retry_at`).
7. `0007_multichannel_communication_whatsapp_voice.sql` — Todas as tabelas da Central de Comunicação (`communication_channels`, `communication_consents`, `communication_templates`, `communication_conversations`, `communication_messages`, `communication_calls`, `communication_assignments`, `communication_handoffs`, `communication_usage`, `communication_audit_logs`, `autonomous_missions`) com isolamento por `organization_id` e triggers de integridade.
8. `0008_rls_security_policies_and_audit_triggers.sql` — `public.security_audit_logs`, remoção dinâmica de políticas antigas nas 35 tabelas, ativação de RLS estrita com RBAC granular, proteção de escrita exclusiva server-side em execuções/custos/auditoria/estados críticos e triggers de integridade no CRM core. *(Nota técnica: a linha 174 usa `foreach r_pol.tablename in array v_tables loop`, o que gera erro PL/pgSQL em instalações limpas; substitua por uma variável escalar `v_tbl text` ao aplicar manualmente ou aplique a `0010_olhar_crm_standalone.sql` logo após.)*
9. `0009_supabase_realtime_publication.sql` — `REPLICA IDENTITY FULL` e adição idempotente das 18 tabelas em tempo real à publicação `supabase_realtime`.
10. `0010_olhar_crm_standalone.sql` — Consolidação não-destrutiva para OLHAR CRM 100% independente: define `DEFAULT 'olhar-crm'` nas colunas legadas `product_scope` (incluindo as 11 tabelas da `0007`), restringe funções RPC/seed exclusivamente ao OLHAR CRM, simplifica triggers para isolamento estrito por `organization_id` e assegura RLS + Realtime de forma idempotente.

> **Importante:** As migrations antigas `20261216_phase2_olhar_ai_staging.sql` e `20261217_multichannel_communication_engine.sql` permanecem no histórico apenas como referência legada; em projetos novos, utilize a sequência `0001` a `0010`.

---

## 2. Extensões Postgres Necessárias

Confirme no Dashboard do Supabase (**Database -> Extensions**) ou via CLI:

- `pgcrypto` (schema `extensions`) — geração de UUIDs e hash SHA-256 (`digest`, `gen_random_bytes`) para tokens de convite.
- `citext` (schema `extensions`) — comparação case-insensitive de emails em `profiles` e `organization_invitations`.
- `pg_trgm` (schema `extensions`) — índices de pesquisa textual para contactos/leads.
- **Supabase Vault** (`supabase_vault`) — ativar no dashboard se utilizar referências `vault_secret_ref` em `public.integrations` e `public.communication_channels`.

---

## 3. Configuração do Supabase Auth (URLs, Redirects e Email Templates)

No painel **Authentication -> URL Configuration**:
- **Site URL**: `https://<dominio-producao>` (e URL de preview/staging no projeto de staging).
- **Additional Redirect URLs**:
  - `https://<dominio-producao>/**`
  - `http://localhost:3000/**` (apenas no projeto de Staging/Desenvolvimento; **remover em Produção**).
- Ativar **Confirm email** em Produção (**Authentication -> Providers -> Email**).
- Configurar SMTP personalizado (ex.: Resend, Postmark ou SendGrid) em **Project Settings -> Auth -> SMTP Settings** para evitar limites de taxa do SMTP padrão do Supabase.
- Personalizar templates de **Confirm signup**, **Reset password** e **Invite user** com a identidade **OLHAR CRM**.

---

## 4. Supabase Storage (Políticas de Buckets)

Caso habilite anexos de áudio, transcrições ou exportações no Storage:
1. Criar buckets privados (`crm-attachments`, `voice-recordings`). **Nunca** marcar buckets com dados de clientes como públicos.
2. Prefixo obrigatório de caminho por tenant: `<organization_id>/<resource>/<file>`.
3. Aplicar políticas `storage.objects` utilizando `public.is_active_org_member((storage.foldername(name))[1]::uuid)` para leitura e `public.has_org_permission(..., 'crm.write')` para upload.

---

## 5. Supabase Realtime

A Migration `0009` configura automaticamente:
- Publicação `supabase_realtime` com `REPLICA IDENTITY FULL` nas 18 tabelas autorizadas (`leads`, `lead_events`, `client_contacts`, `crm_settings`, `clients`, `activities`, `appointments`, `notifications`, `ai_agents`, `ai_conversations`, `ai_messages`, `ai_agent_runs`, `automation_runs`, `communication_conversations`, `communication_messages`, `communication_calls`, `communication_handoffs`, `autonomous_missions`).
- Confirme em **Database -> Replication** no Supabase Dashboard que `supabase_realtime` está ativa e respeita RLS (por padrão no Supabase Realtime v2, mudanças `postgres_changes` só são entregues a clientes autenticados cujo JWT satisfaz a política `SELECT` da tabela).

---

## 6. Segredos no Supabase Vault e Credenciais de Integrações

A tabela `public.integrations` e `public.communication_channels` possuem trigger (`prevent_plaintext_secrets_in_integrations`) que **rejeita qualquer chave** com nome `api_key`, `auth_token`, `access_token`, `refresh_token`, `client_secret`, `private_key`, `secret`, `password`, `bearer` ou `authorization` em `config`.

- Armazene credenciais por organização no **Supabase Vault** (`vault.create_secret`) ou em variáveis de ambiente do servidor.
- Guarde apenas o identificador lógico em `vault_secret_ref`.
- Nunca grave tokens OAuth, chaves OpenAI ou Twilio Auth Tokens na tabela `integrations.config`.

---

## 7. Checklist de Validação de RLS

Depois de aplicar `0001`–`0010` em Staging:
- Confirmar que todas as 35 tabelas listadas na `0008` têm `rowsecurity = true` em `pg_tables`.
- Confirmar que um utilizador autenticado **sem** registo em `organization_members` recebe `0` linhas em `leads`, `clients`, `ai_conversations` e `communication_messages`.
- Confirmar que um membro com papel `viewer` consegue ler (`SELECT`) mas recebe erro `42501` ao tentar `INSERT/UPDATE/DELETE` em `leads` ou `crm_settings`.
- Confirmar que qualquer cliente autenticado no browser é bloqueado ao tentar `INSERT` direto em `ai_agent_runs`, `ai_audit_logs`, `communication_usage`, `communication_audit_logs`, `communication_messages`, `communication_calls`, `automation_runs` e `security_audit_logs`.

---

## 8. Webhooks Externos e Rotas Serverless

O backend expõe endpoints de webhook Twilio sob `/api/communication/webhooks?hook=...`:
- `?hook=whatsapp`
- `?hook=voice`
- `?hook=voice-turn`
- `?hook=voice-status`

**Regra crítica:** Todos os 4 endpoints exigem o cabeçalho `X-Twilio-Signature` válido calculado sobre o URL público completo (`https://<dominio>/api/communication/webhooks?hook=...`) e os parâmetros POST recebidos. Configure o `APP_URL` corretamente na Vercel para garantir reconstrução exata do URL durante a validação de assinatura atrás de proxies reversos.

---

## 9. Variáveis de Ambiente na Vercel (`VITE_*` vs Server-Only)

### Variáveis públicas de browser (`VITE_*` — seguras para bundling)
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_ALLOWED_ORIGINS` (origens permitidas pelo backend CORS, sem `*`)

### Variáveis estritamente server-only (NUNCA prefixar com `VITE_`)
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — **estritamente proibida no frontend**; validada via guarda `typeof window !== 'undefined'` em `src/server/auth/supabaseAdmin.ts`.
- `OPENAI_API_KEY`
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_NUMBER`
- `TWILIO_VOICE_NUMBER`
- `INNGEST_EVENT_KEY`
- `INNGEST_SIGNING_KEY`
- `APP_URL` (URL canónica HTTPS da aplicação na Vercel)

Consulte o ficheiro `.env.example` na raiz do repositório para a lista completa e comentários.

---

## 10. Isolamento Staging vs Produção e Multi-Tenancy Independente

- Utilize **dois projetos Supabase distintos** (`olhar-crm-staging` e `olhar-crm-prod`), exclusivos do OLHAR CRM. Nunca ligue `localhost` ou builds de preview à base de produção.
- O isolamento entre organizações clientes é imposto exclusivamente por `organization_id` através de políticas RLS baseadas em `auth.uid()`, `is_active_org_member` e `has_org_permission`, além de triggers SQL que bloqueiam referências cruzadas entre tenants diferentes.

---

## 11. Backups, PITR e Retenção

No Supabase Produção:
- Ativar **Daily Backups** e **Point-in-Time Recovery (PITR)** (plano Pro+).
- Configurar política de retenção mínima de 14–30 dias para auditoria (`ai_audit_logs`, `communication_audit_logs`, `security_audit_logs`).
- Exportar snapshots antes de aplicar novas migrations em produção.

---

## 12. Testes de Fumo Pós-Deploy (Smoke Tests)

Após configurar Staging/Produção:
1. Criar utilizador real via Supabase Auth -> confirmar criação automática em `public.profiles`.
2. Criar organização -> confirmar criação automática em `organization_members` (`role = 'owner'`).
3. Criar/editar lead e contacto -> recarregar a página -> confirmar persistência no Postgres sem `localStorage`.
4. Abrir dois browsers na mesma organização -> editar lead num deles -> confirmar atualização imediata via Supabase Realtime no outro.
5. Enviar pergunta no OLHAR AI -> confirmar registo em `ai_conversations`, `ai_messages`, `ai_agent_runs` (com `agent_uuid` preenchido) e `ai_audit_logs`.
6. Simular chamada/WhatsApp webhook assinado -> confirmar resposta `200`; enviar pedido sem assinatura -> confirmar `403`.

---

## 13. Monitorização e Alertas

- Monitorizar logs da Vercel (`/api/health`, `/api/ai/*`, `/api/communication/*`) para taxas de erro `401`, `403` e `5xx`.
- Monitorizar no Supabase Dashboard (**Reports -> Database & Auth & Realtime**): ligações simultâneas Realtime, falhas de autenticação, consumo diário em `communication_usage` e registos em `security_audit_logs`.
- Configurar alertas na Twilio Console para falhas de entrega WhatsApp ou erros `403/500` nos webhooks.

---

## 14. Plano de Rollback

1. **Rollback de aplicação na Vercel**: Promover imediatamente o deployment anterior funcional no painel Deployments da Vercel.
2. **Rollback de base de dados**: Como as migrations `0001`–`0009` são estruturais, em caso de erro durante rollout em Produção, restaurar via **PITR** do Supabase para o timestamp imediatamente anterior à janela de manutenção.
3. **Contenção de comunicação autónoma**: Desativar imediatamente `autonomous_outreach` em `ai_execution_policies` ou pausar missões em `autonomous_missions` sem necessidade de redeploy.
