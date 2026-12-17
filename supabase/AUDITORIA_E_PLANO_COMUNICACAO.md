# Auditoria da Base de Dados e Plano de Alteração — Comunicação Multicanal IA
**Produtos abrangidos:** `OLHAR CRM` (`olhar-crm`) e `RedeAula CRM` (`redeaula-crm`)  
**Estado:** Auditoria realizada sobre `supabase/schema.sql`, `supabase/migrations/20261216_phase2_olhar_ai_staging.sql`, `src/lib/supabase.ts` e `src/server/`.  
**Regra cumprida:** Nenhuma migration SQL foi executada automaticamente em produção.

---

## 1. Inventário do que já existe

### Tabelas existentes
| Tabela | Origem | Políticas RLS | Papel |
|---|---|---|---|
| `public.leads` | `schema.sql` + `20261216` | `auth.uid() = user_id` | Clientes / oportunidades de negócio |
| `public.lead_events` | `schema.sql` + `20261216` | `auth.uid() = user_id` | Histórico de contactos e marcações |
| `public.crm_settings` | `schema.sql` + `20261216` | `auth.uid() = user_id` | Definições por utilizador/empresa |
| `public.client_contacts` | `20261216` | `user_id` ou `is_active_org_member(organization_id)` | Contactos associados a cada cliente |
| `public.organizations` | `20261216` | `is_active_org_member(id)` | Isolamento multi-organização |
| `public.organization_members` | `20261216` | `is_active_org_member` / `is_org_admin_or_owner` | Papéis RBAC (`owner`, `admin`, `manager`, `agent`, `viewer`) |
| `public.ai_agents` | `20261216` | `is_active_org_member` / `is_org_admin_or_owner` | Definição dos 9 agentes por organização |
| `public.ai_agent_assignments` | `20261216` | `is_active_org_member` / `is_org_admin_or_owner` | Permissões por utilizador/agente |
| `public.ai_conversations`, `public.ai_messages`, `public.ai_agent_runs`, `public.ai_execution_policies`, `public.ai_audit_logs` | `20261216` | Isolamento estrito por `organization_id` | Chat interno, idempotência, políticas e auditoria |

### Endpoints e integrações existentes
- `/api/health`, `/api/ai/agents`, `/api/ai/context`, `/api/ai/sync`, `/api/ai/conversations`, `/api/ai/audit`, `/api/ai/chat`, `/api/ai/transcribe`, `/api/ai/speak`
- Supabase Auth + Postgres client (`src/lib/supabase.ts` e `src/server/ai/supabaseRepository.ts`)
- Providers IA no servidor (`src/server/providers/aiProvider.ts`: OpenAI e Gemini)

---

## 2. Problemas e Lacunas Identificadas

1. **Dados iniciais escolares removidos:** `initialData.ts` e `schema.sql` continham referências específicas a colégios/escolas e leads fictícios pré-preenchidos. Foram removidos para que o sistema sirva qualquer empresa e comece limpo, gravando apenas registos inseridos manualmente ou pelo OLHAR AI.
2. **Isolamento entre produtos (`OLHAR CRM` vs `RedeAula CRM`):** Faltava `product_scope` (`'olhar-crm' | 'redeaula-crm'`) para garantir que um motor partilhado nunca misture clientes, canais, conversas ou custos entre produtos.
3. **Permissões granulares por agente no backend:** `ai_agents` não possuía flags de WhatsApp, voz, chamadas ativas, autonomia, horário de atendimento, limite diário, idioma, personalidade e departamento.
4. **Tabelas multicanal ausentes:** Faltavam `communication_channels`, `communication_conversations`, `communication_messages`, `communication_calls`, `communication_consents`, `communication_assignments`, `communication_usage`, `communication_handoffs`, `communication_templates`, `communication_audit_logs`.
5. **Persistência de `client_contacts` no browser:** `src/lib/supabase.ts` não sincronizava `client_contacts` ao ler/guardar leads — corrigido.

---

## 3. Plano de Aplicação da Migration (`20261217_multichannel_communication_engine.sql`)

1. **Validar em Staging primeiro:** Aplicar `supabase/migrations/20261216_phase2_olhar_ai_staging.sql` (caso ainda não esteja aplicada) e de seguida `supabase/migrations/20261217_multichannel_communication_engine.sql`.
2. **Configurar segredos no servidor / Vercel (nunca no frontend):**
   - `OPENAI_API_KEY`, `OPENAI_REALTIME_MODEL`
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `TWILIO_VOICE_NUMBER`, `TWILIO_WEBHOOK_BASE_URL`
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
3. **Configurar Webhooks na Twilio Console:**
   - WhatsApp Inbound Webhook: `POST https://<dominio>/api/communication/webhooks/twilio-whatsapp`
   - Voice Inbound Webhook: `POST https://<dominio>/api/communication/webhooks/twilio-voice`
   - Voice Status Callback: `POST https://<dominio>/api/communication/webhooks/twilio-voice-status`
4. **Ativar produção:** Só após validar RLS multi-tenant + assinaturas `X-Twilio-Signature` em staging, aplicar a migration no projeto Supabase de produção.
