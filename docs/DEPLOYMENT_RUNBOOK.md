# Runbook de Deployment — OLHAR CRM

> **Pré-condição:** Este runbook orienta o lançamento manual controlado em **Staging** e depois **Produção**. Não execute contra dados reais sem validar primeiro em Staging.

---

## Fase 1 — Preparação de Base de Dados (Supabase Staging primeiro, depois Produção)

1. Aceda ao projeto Supabase de destino e confirme as extensões ativas (`pgcrypto`, `citext`, `pg_trgm`).
2. Execute as migrations pela ordem exata (`0001` até `0010`) via Supabase CLI (`supabase db push` / `psql`) ou SQL Editor:
   - `0001_core_extensions_and_profiles.sql`
   - `0002_organizations_roles_members_invites.sql`
   - `0003_crm_clients_leads_pipeline_settings.sql`
   - `0004_crm_activities_tasks_appointments.sql`
   - `0005_olhar_ai_agents_conversations_policies_audit.sql`
   - `0006_integrations_notifications_automations.sql`
   - `0007_multichannel_communication_whatsapp_voice.sql`
   - `0008_rls_security_policies_and_audit_triggers.sql` *(nota: corrigir `foreach r_pol.tablename` -> variável escalar `v_tbl text` na linha 174 caso execute numa instalação limpa antes de `0010`)*
   - `0009_supabase_realtime_publication.sql`
   - `0010_olhar_crm_standalone.sql` *(consolida defaults standalone, isolamento estrito por `organization_id`, RLS idempotente e Realtime)*
3. Confirme que todas as tabelas possuem RLS ativa (`select tablename, rowsecurity from pg_tables where schemaname = 'public'`) e que `supabase_realtime` lista as 18 tabelas esperadas (`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`).

---

## Fase 2 — Configuração de Variáveis de Ambiente na Vercel

Configure os ambientes **Preview (Staging)** e **Production** separadamente:

1. **Browser (`VITE_*`)**:
   - `VITE_SUPABASE_URL` -> URL do projeto Supabase correspondente
   - `VITE_SUPABASE_ANON_KEY` -> Anon Key pública do projeto
   - `VITE_ALLOWED_ORIGINS` -> URL canónica exata da instância (ex.: `https://crm.suaempresa.com`)
2. **Server-Only (sem prefixo `VITE_`)**:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (**Nunca expor em `VITE_*`**)
   - `APP_URL` -> URL HTTPS público completo (usado na validação `X-Twilio-Signature` e callbacks Twilio)
   - `OPENAI_API_KEY`
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `TWILIO_VOICE_NUMBER`
   - `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` (se utilizar orquestração Inngest)

---

## Fase 3 — Verificação de Build e Limites Vercel

Antes de promover o deploy, confirme localmente:
- Número de funções serverless em `api/` está dentro do limite do plano Vercel (`<= 12` ficheiros; atualmente existem `12` ficheiros em `api/`).
- `npm test` — 100% dos testes passam.
- `npm run lint` (`tsc --noEmit`) — sem erros de tipagem.
- `npm run build` (`vite build`) — bundle compilado sem incluir `SUPABASE_SERVICE_ROLE_KEY`.

---

## Fase 4 — Configuração dos Webhooks Twilio

No painel Twilio Console, associe os webhooks ao domínio HTTPS público (`APP_URL`):

- **WhatsApp Inbound**: `POST https://<APP_URL>/api/communication/webhooks?hook=whatsapp`
- **Voice Inbound**: `POST https://<APP_URL>/api/communication/webhooks?hook=voice`
- **Voice Gather / Status**: configurados automaticamente nos TwiML devolvidos pelo backend (`?hook=voice-turn` e `?hook=voice-status`), todos protegidos por `X-Twilio-Signature`.

---

## Fase 5 — Verificação Pós-Deploy (Smoke Checks)

1. `GET https://<APP_URL>/api/health` responde `200 OK` sem expor segredos.
2. Registo/login via Supabase Auth abre workspace persistido em PostgreSQL.
3. Criação de lead/contacto sobrevive a refresh (`F5`) e sincroniza em tempo real entre dois browsers da mesma organização.
4. Pedido sem `X-Twilio-Signature` para `/api/communication/webhooks?hook=voice-turn` retorna `403`.
5. Pedido anónimo para `/api/ai/chat` retorna `401`.

---

## Fase 6 — Rollback de Emergência

1. Reverter imediatamente o deployment na Vercel para a versão estável anterior.
2. Se houver alteração de schema incompatível, restaurar o snapshot/PITR no Supabase Dashboard para o instante imediatamente anterior ao deploy.
3. Em caso de incidente com envio automático, desativar `autonomous_outreach` nas políticas da organização afetada (`ai_execution_policies`) e pausar missões em `autonomous_missions`.
