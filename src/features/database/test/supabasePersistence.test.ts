import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  acceptOrganizationInvitation,
  createWorkspaceOrganization,
  deleteSupabaseLead,
  ensureUserWorkspaceOrganization,
  fetchOrganizationMembers,
  fetchSupabaseActivities,
  fetchSupabaseAppointments,
  fetchSupabaseClients,
  fetchSupabaseLeads,
  fetchSupabaseLeadsResult,
  fetchSupabaseSettings,
  fetchSupabaseSettingsResult,
  fetchUserOrganizationsResult,
  fetchUserProfile,
  insertSupabaseEvent,
  inviteOrganizationMember,
  upsertSupabaseActivity,
  upsertSupabaseAppointment,
  upsertSupabaseClient,
  upsertSupabaseLead,
  upsertSupabaseSettings,
} from '../../../lib/supabase';
import {
  createAndValidateOlharOrganization,
  OLHAR_BOOTSTRAP_OWNER_EMAIL,
  OLHAR_BOOTSTRAP_OWNER_ID,
} from '../../admin/olharBootstrap';
import {
  handleGetConversations,
  handlePostChat,
} from '../../../server/ai/httpRouter';
import { SupabaseAiRepository } from '../../../server/ai/supabaseRepository';
import { JwtVerifier } from '../../../server/auth/authMiddleware';
import { AiCommunicationEngine } from '../../../server/communication/communicationEngine';
import {
  handleGetCommunicationState,
  handlePostCommunicationUnifiedAction,
} from '../../../server/communication/communicationRouter';
import { CommunicationStore } from '../../../server/communication/communicationStore';
import { SupabaseCommunicationRepository } from '../../../server/communication/supabaseCommunicationRepo';
import { DeterministicTestProvider } from '../../../server/providers/aiProvider';

type TableRow = Record<string, unknown>;

interface SimDatabase {
  users: Map<string, { id: string; email: string; fullName: string }>;
  profiles: TableRow[];
  organizations: TableRow[];
  organization_members: TableRow[];
  organization_invitations: TableRow[];
  clients: TableRow[];
  client_contacts: TableRow[];
  leads: TableRow[];
  lead_events: TableRow[];
  activities: TableRow[];
  appointments: TableRow[];
  crm_settings: TableRow[];
  ai_agents: TableRow[];
  ai_execution_policies: TableRow[];
  ai_agent_assignments: TableRow[];
  ai_conversations: TableRow[];
  ai_messages: TableRow[];
  ai_agent_runs: TableRow[];
  ai_audit_logs: TableRow[];
  notifications: TableRow[];
  integrations: TableRow[];
  automation_runs: TableRow[];
  security_audit_logs: TableRow[];
  communication_channels: TableRow[];
  communication_consents: TableRow[];
  communication_templates: TableRow[];
  communication_conversations: TableRow[];
  communication_messages: TableRow[];
  communication_calls: TableRow[];
  communication_handoffs: TableRow[];
  communication_usage: TableRow[];
  communication_audit_logs: TableRow[];
  autonomous_missions: TableRow[];
}

function createRelationalPostgresSim(): SimDatabase {
  return {
    users: new Map(),
    profiles: [],
    organizations: [],
    organization_members: [],
    organization_invitations: [],
    clients: [],
    client_contacts: [],
    leads: [],
    lead_events: [],
    activities: [],
    appointments: [],
    crm_settings: [],
    ai_agents: [],
    ai_execution_policies: [],
    ai_agent_assignments: [],
    ai_conversations: [],
    ai_messages: [],
    ai_agent_runs: [],
    ai_audit_logs: [],
    notifications: [],
    integrations: [],
    automation_runs: [],
    security_audit_logs: [],
    communication_channels: [],
    communication_consents: [],
    communication_templates: [],
    communication_conversations: [],
    communication_messages: [],
    communication_calls: [],
    communication_handoffs: [],
    communication_usage: [],
    communication_audit_logs: [],
    autonomous_missions: [],
  };
}

function registerAuthUserSim(
  db: SimDatabase,
  user: { id: string; email: string; fullName: string },
): string {
  db.users.set(user.id, user);
  const nowIso = new Date().toISOString();
  const exists = db.profiles.some((p) => p.id === user.id);
  if (!exists) {
    // Simula trigger handle_new_auth_user() da Migration 0001
    db.profiles.push({
      id: user.id,
      email: user.email.toLowerCase(),
      full_name: user.fullName,
      avatar_url: null,
      phone_e164: null,
      default_organization_id: null,
      locale: 'pt-PT',
      is_active: true,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  return `jwt.${Buffer.from(user.id).toString('base64url')}.sig`;
}

const CLIENT_READ_ONLY_TABLES = new Set([
  'ai_agent_runs',
  'ai_audit_logs',
  'communication_usage',
  'communication_audit_logs',
  'communication_messages',
  'communication_calls',
  'automation_runs',
  'security_audit_logs',
]);

function createRlsSupabaseClient(
  db: SimDatabase,
  authUid: string,
  opts?: { isServiceRole?: boolean },
): SupabaseClient {
  const isServiceRole = Boolean(opts?.isServiceRole);
  const getMember = (orgId: unknown) =>
    db.organization_members.find(
      (m) =>
        m.organization_id === orgId &&
        m.user_id === authUid &&
        m.status === 'active',
    );

  const canReadRow = (table: string, row: TableRow): boolean => {
    if (isServiceRole) return true;
    if (table === 'profiles') return row.id === authUid;
    if (table === 'organizations') return Boolean(getMember(row.id));
    if (table === 'organization_members') {
      return row.user_id === authUid || Boolean(getMember(row.organization_id));
    }
    if (table === 'organization_invitations') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    if (table === 'notifications') {
      return row.user_id === authUid && Boolean(getMember(row.organization_id));
    }
    return Boolean(getMember(row.organization_id));
  };

  const canWriteRow = (table: string, row: TableRow): boolean => {
    if (isServiceRole) return true;
    if (CLIENT_READ_ONLY_TABLES.has(table)) return false;
    if (table === 'profiles') return row.id === authUid;
    if (table === 'organization_invitations') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    if (table === 'organization_members') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    if (table === 'ai_execution_policies' || table === 'integrations' || table === 'ai_agents') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    if (table === 'crm_settings') {
      const m = getMember(row.organization_id);
      return Boolean(m && ['owner', 'admin', 'manager'].includes(String(m.role)));
    }
    const m = getMember(row.organization_id);
    if (!m) return false;
    return String(m.role) !== 'viewer';
  };

  const getRows = (table: string): TableRow[] => {
    const ref = (db as unknown as Record<string, TableRow[]>)[table];
    return Array.isArray(ref) ? ref : [];
  };

  const buildQuery = (table: string) => {
    const filters: ((r: TableRow) => boolean)[] = [];
    let orderBy: { col: string; asc: boolean } | null = null;
    let limitNum: number | null = null;
    let headCountOnly = false;

    const applyFilters = (rows: TableRow[]) => {
      let out = rows
        .filter((r) => canReadRow(table, r))
        .filter((r) => filters.every((fn) => fn(r)))
        .map((r) => ({ ...r }));
      if (orderBy) {
        const { col, asc } = orderBy;
        out.sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (typeof av === 'number' && typeof bv === 'number') {
            return asc ? av - bv : bv - av;
          }
          const as = String(av ?? '');
          const bs = String(bv ?? '');
          return asc ? as.localeCompare(bs) : bs.localeCompare(as);
        });
      }
      if (limitNum !== null) out = out.slice(0, limitNum);
      return out;
    };

    const q = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        if (opts?.head) headCountOnly = true;
        return q;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return q;
      },
      in(col: string, vals: unknown[]) {
        filters.push((r) => vals.includes(r[col]));
        return q;
      },
      gte(col: string, val: unknown) {
        filters.push((r) => String(r[col] ?? '') >= String(val ?? ''));
        return q;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderBy = { col, asc: opts?.ascending ?? true };
        return q;
      },
      limit(n: number) {
        limitNum = n;
        return q;
      },
      async maybeSingle() {
        const res = applyFilters(getRows(table));
        return { data: res[0] || null, error: null };
      },
      async single() {
        const res = applyFilters(getRows(table));
        if (!res[0]) {
          return { data: null, error: { code: 'PGRST116', message: 'Row not found' } };
        }
        return { data: res[0], error: null };
      },
      then<TResult1 = unknown>(
        onfulfilled?: (value: { data: TableRow[] | null; count?: number; error: null }) => TResult1,
      ) {
        const res = applyFilters(getRows(table));
        if (headCountOnly) {
          return Promise.resolve({ data: null, count: res.length, error: null }).then(
            onfulfilled as never,
          );
        }
        return Promise.resolve({ data: res, count: res.length, error: null }).then(
          onfulfilled as never,
        );
      },
      insert(payload: TableRow | TableRow[]) {
        const items = Array.isArray(payload) ? payload : [payload];
        const rows = getRows(table);
        for (const item of items) {
          if (!canWriteRow(table, item)) {
            const err = {
              code: '42501',
              message: `new row violates row-level security policy for table "${table}"`,
            };
            return {
              select: () => ({
                single: async () => ({ data: null, error: err }),
              }),
              error: err,
              then: (fn: (v: { data: null; error: typeof err }) => unknown) =>
                Promise.resolve({ data: null, error: err }).then(fn),
            };
          }
          if (table === 'ai_agent_runs') {
            const dup = rows.find(
              (r) =>
                r.organization_id === item.organization_id &&
                r.idempotency_key === item.idempotency_key,
            );
            if (dup) {
              const err = { code: '23505', message: 'duplicate key value violates unique constraint' };
              return {
                select: () => ({
                  single: async () => ({ data: null, error: err }),
                }),
                error: err,
                then: (fn: (v: { data: null; error: typeof err }) => unknown) =>
                  Promise.resolve({ data: null, error: err }).then(fn),
              };
            }
          }
          rows.push({
            ...item,
            created_at: item.created_at ?? new Date().toISOString(),
            updated_at: item.updated_at ?? new Date().toISOString(),
          });
        }
        const inserted = items[0];
        return {
          select: () => ({
            single: async () => ({ data: { ...inserted }, error: null }),
          }),
          error: null,
          then: (fn: (v: { data: TableRow[]; error: null }) => unknown) =>
            Promise.resolve({ data: items, error: null }).then(fn),
        };
      },
      async upsert(payload: TableRow | TableRow[], opts?: { onConflict?: string }) {
        const items = Array.isArray(payload) ? payload : [payload];
        const rows = getRows(table);
        const conflictCol = opts?.onConflict || 'id';

        for (const item of items) {
          if (!canWriteRow(table, item)) {
            return {
              data: null,
              error: {
                code: '42501',
                message: `new row violates row-level security policy for table "${table}"`,
              },
            };
          }
          const idx = rows.findIndex((r) => r[conflictCol] === item[conflictCol]);
          if (idx >= 0) {
            if (!canWriteRow(table, rows[idx])) {
              return {
                data: null,
                error: { code: '42501', message: 'RLS violation on update' },
              };
            }
            rows[idx] = { ...rows[idx], ...item };
          } else {
            rows.push({
              ...item,
              id: item.id || crypto.randomUUID(),
              created_at: item.created_at ?? new Date().toISOString(),
              updated_at: item.updated_at ?? new Date().toISOString(),
            });
          }
        }
        return { data: items, error: null };
      },
      update(patch: TableRow) {
        const uFilters: ((r: TableRow) => boolean)[] = [];
        const executeUpdate = (): { data: TableRow[] | null; error: { code: string; message: string } | null } => {
          const rows = getRows(table);
          const updated: TableRow[] = [];
          for (let i = 0; i < rows.length; i += 1) {
            if (uFilters.every((fn) => fn(rows[i]))) {
              if (!canWriteRow(table, rows[i])) {
                return {
                  data: null,
                  error: { code: '42501', message: 'RLS violation on update' },
                };
              }
              rows[i] = { ...rows[i], ...patch };
              updated.push({ ...rows[i] });
            }
          }
          return { data: updated, error: null };
        };
        const updater = {
          eq(col: string, val: unknown) {
            uFilters.push((r) => r[col] === val);
            return updater;
          },
          select(_cols?: string) {
            return updater;
          },
          then<TResult1 = unknown>(
            onfulfilled?: (v: { data: TableRow[] | null; error: { code: string; message: string } | null }) => TResult1,
          ) {
            return Promise.resolve(executeUpdate()).then(onfulfilled as never);
          },
        };
        return updater;
      },
      delete() {
        const dFilters: ((r: TableRow) => boolean)[] = [];
        const executeDelete = (): { data: TableRow[] | null; error: null } => {
          const ref = getRows(table);
          const deleted: TableRow[] = [];
          const kept: TableRow[] = [];
          for (const r of ref) {
            if (canWriteRow(table, r) && dFilters.every((fn) => fn(r))) {
              deleted.push({ ...r });
            } else {
              kept.push(r);
            }
          }
          ref.length = 0;
          ref.push(...kept);
          return { data: deleted, error: null };
        };
        const deleter = {
          eq(col: string, val: unknown) {
            dFilters.push((r) => r[col] === val);
            return deleter;
          },
          select(_cols?: string) {
            return deleter;
          },
          then<TResult1 = unknown>(
            onfulfilled?: (v: { data: TableRow[] | null; error: null }) => TResult1,
          ) {
            return Promise.resolve(executeDelete()).then(onfulfilled as never);
          },
        };
        return deleter;
      },
    };
    return q;
  };

  return {
    from: (table: string) => buildQuery(table),
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      const user = db.users.get(authUid);
      if (!user) {
        return { data: null, error: { code: '42501', message: 'Utilizador não autenticado' } };
      }
      if (fnName === 'create_organization_with_owner') {
        const orgId = crypto.randomUUID();
        const orgName = String(args.p_name || 'Nova Organização').trim();
        const slug = `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${orgId.slice(0, 6)}`;
        const nowIso = new Date().toISOString();

        db.organizations.push({
          id: orgId,
          name: orgName,
          slug,
          owner_user_id: authUid,
          is_personal: Boolean(args.p_is_personal),
          status: 'active',
          created_at: nowIso,
          updated_at: nowIso,
        });

        db.organization_members.push({
          id: crypto.randomUUID(),
          organization_id: orgId,
          user_id: authUid,
          role: 'owner',
          status: 'active',
          display_name: user.fullName,
          created_at: nowIso,
          updated_at: nowIso,
        });

        db.ai_execution_policies.push({
          id: crypto.randomUUID(),
          organization_id: orgId,
          name: 'default',
          allow_chat: true,
          allow_assisted: true,
          allow_autonomous: false,
          allow_external_actions: false,
          max_requests_per_user_hour: 120,
          max_tokens_per_request: 1400,
          is_default: true,
          created_at: nowIso,
        });

        const prof = db.profiles.find((p) => p.id === authUid);
        if (prof && !prof.default_organization_id) {
          prof.default_organization_id = orgId;
        }
        return { data: orgId, error: null };
      }

      if (fnName === 'create_organization_invitation') {
        const orgId = String(args.p_organization_id || '');
        const m = getMember(orgId);
        if (!m || !['owner', 'admin'].includes(String(m.role))) {
          return { data: null, error: { code: '42501', message: 'Sem permissão para convidar' } };
        }
        const token = crypto.randomBytes(24).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const invId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        db.organization_invitations.push({
          id: invId,
          organization_id: orgId,
          email: String(args.p_email || '').trim().toLowerCase(),
          role: String(args.p_role || 'agent'),
          token_hash: tokenHash,
          status: 'pending',
          invited_by: authUid,
          expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
          created_at: nowIso,
        });
        return { data: { ok: true, invitation_id: invId, token }, error: null };
      }

      if (fnName === 'accept_organization_invitation') {
        const token = String(args.p_token || '');
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const inv = db.organization_invitations.find(
          (i) => (i.token_hash === tokenHash || i.token === token) && i.status === 'pending',
        );
        if (!inv) {
          return {
            data: { ok: false, status: 'invalid', error: 'Convite inválido ou expirado.' },
            error: null,
          };
        }
        if (new Date(String(inv.expires_at)).getTime() < Date.now()) {
          inv.status = 'expired';
          return {
            data: { ok: false, status: 'expired', error: 'Este convite expirou.' },
            error: null,
          };
        }
        if (String(inv.email).toLowerCase() !== user.email.toLowerCase()) {
          return { data: null, error: { code: '42501', message: 'Email não corresponde ao convite' } };
        }
        inv.status = 'accepted';
        const orgId = String(inv.organization_id);
        const existing = db.organization_members.find(
          (m) => m.organization_id === orgId && m.user_id === authUid,
        );
        if (existing) {
          existing.role = inv.role;
          existing.status = 'active';
        } else {
          db.organization_members.push({
            id: crypto.randomUUID(),
            organization_id: orgId,
            user_id: authUid,
            role: inv.role,
            status: 'active',
            display_name: user.fullName,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
        }
        return { data: { ok: true, status: 'accepted', organization_id: orgId }, error: null };
      }

      return { data: null, error: { code: '42883', message: `Unknown RPC ${fnName}` } };
    },
  } as unknown as SupabaseClient;
}

function makeVerifier(db: SimDatabase): JwtVerifier {
  return {
    async verifyUserJwt(jwt: string) {
      const parts = jwt.split('.');
      if (parts.length !== 3 || parts[0] !== 'jwt') return null;
      try {
        const uid = Buffer.from(parts[1], 'base64url').toString('utf8');
        const user = db.users.get(uid);
        if (!user) return null;
        return { id: user.id, email: user.email };
      } catch {
        return null;
      }
    },
  };
}

test('FASE 6 (1-12): Multi-tenancy, RLS, Auth, CRUD, Agentes AI, Comunicação e Persistência', async () => {
  const db = createRelationalPostgresSim();
  const verifier = makeVerifier(db);
  const provider = new DeterministicTestProvider();

  const ownerAId = '11111111-1111-4111-8111-111111111111';
  const agentAId = '22222222-2222-4222-8222-222222222222';
  const viewerAId = '33333333-3333-4333-8333-333333333333';
  const ownerBId = '44444444-4444-4444-8444-444444444444';

  const jwtOwnerA = registerAuthUserSim(db, {
    id: ownerAId,
    email: 'owner.a@empresa-alfa.ao',
    fullName: 'Abismar Alfa',
  });
  const jwtAgentA = registerAuthUserSim(db, {
    id: agentAId,
    email: 'agente.a@empresa-alfa.ao',
    fullName: 'Carla Comercial',
  });
  const jwtViewerA = registerAuthUserSim(db, {
    id: viewerAId,
    email: 'viewer.a@empresa-alfa.ao',
    fullName: 'Leitor Alfa',
  });
  const jwtOwnerB = registerAuthUserSim(db, {
    id: ownerBId,
    email: 'owner.b@empresa-beta.ao',
    fullName: 'Bruno Beta',
  });

  const clientOwnerA = createRlsSupabaseClient(db, ownerAId);
  const clientAgentA = createRlsSupabaseClient(db, agentAId);
  const clientViewerA = createRlsSupabaseClient(db, viewerAId);
  const clientOwnerB = createRlsSupabaseClient(db, ownerBId);

  // 1. Registo e autenticação (profile criado automaticamente a partir do Auth user)
  const profileA = await fetchUserProfile(ownerAId, clientOwnerA);
  assert.ok(profileA, 'Perfil deve ser criado automaticamente no registo Auth');
  assert.equal(profileA.email, 'owner.a@empresa-alfa.ao');
  assert.equal(await fetchUserProfile(ownerAId, clientOwnerB), null, 'Owner B não pode ler perfil alheio');

  // 2. Criação de organização (Org A & Org B)
  const wsA = await ensureUserWorkspaceOrganization(ownerAId, 'Abismar Alfa', 'owner.a@empresa-alfa.ao', clientOwnerA);
  assert.equal(wsA.schemaReady, true);
  assert.ok(wsA.activeOrganization, 'Organização A deve ser provisionada automaticamente');
  const orgAId = wsA.activeOrganization.id;

  const orgBCreate = await createWorkspaceOrganization({ name: 'Empresa Beta Lda' }, clientOwnerB);
  assert.equal(orgBCreate.ok, true);
  const orgBId = orgBCreate.organizationId!;
  assert.notEqual(orgAId, orgBId);

  // 3. Associação de membros (convite + aceitação + viewer RBAC)
  const invAgent = await inviteOrganizationMember(
    { organizationId: orgAId, email: 'agente.a@empresa-alfa.ao', role: 'agent', invitedByUserId: ownerAId },
    clientOwnerA,
  );
  assert.equal(invAgent.ok, true);
  const acceptAgent = await acceptOrganizationInvitation(invAgent.token!, clientAgentA);
  assert.equal(acceptAgent.ok, true);
  assert.equal(acceptAgent.organizationId, orgAId);

  const invViewer = await inviteOrganizationMember(
    { organizationId: orgAId, email: 'viewer.a@empresa-alfa.ao', role: 'viewer', invitedByUserId: ownerAId },
    clientOwnerA,
  );
  assert.equal(invViewer.ok, true);
  const acceptViewer = await acceptOrganizationInvitation(invViewer.token!, clientViewerA);
  assert.equal(acceptViewer.ok, true);

  const membersA = await fetchOrganizationMembers(orgAId, clientOwnerA);
  assert.equal(membersA.length, 3);

  // 4. Criação de clientes
  const now = Date.now();
  const clientRes = await upsertSupabaseClient(
    {
      id: 'cli-angola-1',
      organizationId: orgAId,
      createdByUserId: ownerAId,
      name: 'Sonangol Distribuidora',
      industry: 'Energia',
      primaryContactName: 'Eng. Mateus',
      phone: '+244923111222',
      email: 'mateus@sonangol.example',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    clientOwnerA,
  );
  assert.equal(clientRes.ok, true);
  const clientsA = await fetchSupabaseClients(orgAId, clientAgentA);
  assert.equal(clientsA.length, 1);
  assert.equal(clientsA[0].name, 'Sonangol Distribuidora');

  // 5. Atualização de leads
  const lead1 = {
    id: 'lead-a1',
    organizationId: orgAId,
    clientId: 'cli-angola-1',
    name: 'Sonangol Distribuidora',
    contact: 'Eng. Mateus',
    phone: '+244923111222',
    email: 'mateus@sonangol.example',
    contacts: [
      {
        id: 'cc-1',
        name: 'Eng. Mateus',
        phone: '+244923111222',
        preferredChannel: 'WhatsApp' as const,
        createdAt: now,
      },
    ],
    product: 'Gestão Pro',
    stage: 'Novo lead' as const,
    source: 'Indicação',
    estimatedValue: 2500000,
    createdAt: now,
    updatedAt: now,
    events: [],
    next: null,
  };
  assert.equal((await upsertSupabaseLead(ownerAId, lead1, orgAId, clientOwnerA)).ok, true);
  assert.equal(
    (await upsertSupabaseLead(agentAId, { ...lead1, stage: 'Proposta', updatedAt: now + 1000 }, orgAId, clientAgentA)).ok,
    true,
  );
  const fetchedLeadsA = await fetchSupabaseLeads(agentAId, orgAId, clientAgentA);
  assert.equal(fetchedLeadsA?.length, 1);
  assert.equal(fetchedLeadsA?.[0].stage, 'Proposta');
  assert.equal(fetchedLeadsA?.[0].contacts?.length, 1);

  // 6. Persistência de atividades e compromissos
  const evRes = await insertSupabaseEvent(
    agentAId,
    'lead-a1',
    { id: 'ev-1', t: now + 2000, type: 'Chamada', res: 'Marcou', note: 'Reunião técnica quinta', appt: now + 86400000 },
    orgAId,
    clientAgentA,
  );
  assert.equal(evRes.ok, true);

  assert.equal(
    (
      await upsertSupabaseActivity(
        {
          id: 'act-1',
          organizationId: orgAId,
          leadId: 'lead-a1',
          clientId: 'cli-angola-1',
          assignedUserId: agentAId,
          type: 'call',
          title: 'Chamada inicial concluída',
          status: 'completed',
          priority: 'high',
          createdAt: now,
          updatedAt: now,
        },
        clientAgentA,
      )
    ).ok,
    true,
  );

  assert.equal(
    (
      await upsertSupabaseAppointment(
        {
          id: 'appt-1',
          organizationId: orgAId,
          leadId: 'lead-a1',
          clientId: 'cli-angola-1',
          organizerUserId: agentAId,
          title: 'Apresentação de Proposta',
          channel: 'Visita',
          startsAt: now + 86400000,
          status: 'confirmed',
          createdAt: now,
          updatedAt: now,
        },
        clientAgentA,
      )
    ).ok,
    true,
  );

  assert.equal((await fetchSupabaseActivities(orgAId, clientOwnerA)).length, 1);
  assert.equal((await fetchSupabaseAppointments(orgAId, clientOwnerA)).length, 1);

  // Definições por organização
  await upsertSupabaseSettings(
    ownerAId,
    {
      sellerName: 'Empresa Alfa',
      whatsappTemplate: 'Olá {contacto}',
      currencySymbol: 'Kz',
      products: ['Gestão Pro'],
      sources: ['Indicação'],
      theme: 'dark',
    },
    orgAId,
    clientOwnerA,
  );

  // 7. Histórico dos agentes AI (userClient com RLS + serviceAdminClient após validar JWT/org)
  const serviceAdminClient = createRlsSupabaseClient(db, 'service-role', {
    isServiceRole: true,
  });
  const repoFactory = (jwt: string) => {
    const uid = Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8');
    return new SupabaseAiRepository(createRlsSupabaseClient(db, uid), serviceAdminClient);
  };

  const chatRes = await handlePostChat(
    {
      organizationId: `user-${ownerAId}`, // Mesmo enviando user-<id>, resolveOrgContext resolve orgAId real!
      userId: ownerBId, // Tentativa de spoofing ignorada pelo backend (usa JWT!)
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Resume o funil comercial da organização e o valor da Sonangol.',
      idempotencyKey: 'idem-chat-1',
    },
    {
      headers: { authorization: `Bearer ${jwtOwnerA}` },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: repoFactory,
      provider,
    },
  );
  assert.equal(chatRes.status, 200);
  const chatBody = chatRes.body as { conversation: { id: string; organizationId: string } };
  assert.equal(chatBody.conversation.organizationId, orgAId, 'Deve persistir no UUID real da organização');

  // 8. Isolamento entre organizações (Org B não vê nada da Org A)
  assert.equal((await fetchSupabaseClients(orgAId, clientOwnerB)).length, 0);
  assert.equal((await fetchSupabaseLeads(ownerBId, orgAId, clientOwnerB))?.length, 0);
  assert.equal((await fetchSupabaseActivities(orgAId, clientOwnerB)).length, 0);
  assert.equal((await fetchSupabaseAppointments(orgAId, clientOwnerB)).length, 0);

  const crossOrgChat = await handleGetConversations(
    { organizationId: orgAId, userId: ownerBId },
    {
      headers: { authorization: `Bearer ${jwtOwnerB}` },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: repoFactory,
    },
  );
  assert.equal(crossOrgChat.status, 403, 'Org B deve receber 403 ao tentar aceder conversas da Org A');

  // 9. Bloqueio de acessos não autorizados (sem JWT, token inválido, viewer tentando escrever)
  const unauthChat = await handlePostChat(
    {
      organizationId: orgAId,
      agentId: 'olhar-orchestrator',
      mode: 'manual',
      message: 'Teste sem token',
      idempotencyKey: 'idem-unauth',
    },
    {
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: repoFactory,
      provider,
    },
  );
  assert.equal(unauthChat.status, 401);

  const viewerWriteLead = await upsertSupabaseLead(
    viewerAId,
    { ...lead1, id: 'lead-forged-by-viewer' },
    orgAId,
    clientViewerA,
  );
  assert.equal(viewerWriteLead.ok, false, 'Viewer não pode criar ou editar leads pela política RLS');
  assert.match(viewerWriteLead.error || '', /row-level security/i);

  // 10. Persistência depois de logout e novo login (nova instância de cliente autenticado)
  const freshLoginClientOwnerA = createRlsSupabaseClient(db, ownerAId);
  const reloadedWs = await ensureUserWorkspaceOrganization(ownerAId, 'Abismar Alfa', undefined, freshLoginClientOwnerA);
  assert.equal(reloadedWs.activeOrganization?.id, orgAId);
  const reloadedLeads = await fetchSupabaseLeads(ownerAId, orgAId, freshLoginClientOwnerA);
  assert.equal(reloadedLeads?.length, 1);
  assert.equal(reloadedLeads?.[0].events.length, 1);
  const reloadedSettings = await fetchSupabaseSettings(ownerAId, orgAId, freshLoginClientOwnerA);
  assert.equal(reloadedSettings?.sellerName, 'Empresa Alfa');
  assert.equal(reloadedSettings?.theme, 'dark');

  // 11. Persistência depois de reiniciar o servidor (nova instância de repositório AI + nova instância de CommunicationStore/Engine)
  const restartedConvs = await handleGetConversations(
    { organizationId: orgAId, conversationId: chatBody.conversation.id },
    {
      headers: { authorization: `Bearer ${jwtOwnerA}` },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: (jwt) => repoFactory(jwt), // Nova instância SupabaseAiRepository simulando restart
    },
  );
  assert.equal(restartedConvs.status, 200);
  const convData = restartedConvs.body as { conversations: { id: string }[]; messages: { content: string }[] };
  assert.equal(convData.conversations.length, 1);
  assert.equal(convData.messages.length, 2, 'Histórico completo do agente deve sobreviver ao restart do servidor');

  // Persistência da Central de Comunicação entre restarts de CommunicationStore
  const commStoreBeforeRestart = new CommunicationStore();
  const commEngine1 = new AiCommunicationEngine({ store: commStoreBeforeRestart, provider });
  const commRepoA1 = new SupabaseCommunicationRepository(clientOwnerA, serviceAdminClient);

  const saveChannelRes = await handlePostCommunicationUnifiedAction(
    {
      actionType: 'config',
      kind: 'channel',
      organizationId: orgAId,
      channel: {
        channelType: 'whatsapp',
        provider: 'twilio',
        displayName: 'WhatsApp Oficial Alfa',
        phoneNumberE164: '+244923000999',
        isActive: true,
      },
    },
    {
      headers: { authorization: `Bearer ${jwtOwnerA}` },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: repoFactory,
      communicationRepo: commRepoA1,
    },
    commEngine1,
  );
  assert.equal(saveChannelRes.status, 200);

  // Simula restart criando uma CommunicationStore 100% vazia
  const commStoreAfterRestart = new CommunicationStore();
  const commEngine2 = new AiCommunicationEngine({ store: commStoreAfterRestart, provider });
  const commRepoA2 = new SupabaseCommunicationRepository(
    createRlsSupabaseClient(db, ownerAId),
    serviceAdminClient,
  );
  const stateAfterRestart = await handleGetCommunicationState(
    { organizationId: orgAId },
    {
      headers: { authorization: `Bearer ${jwtOwnerA}` },
      overrideAuthMode: 'supabase-auth',
      jwtVerifier: verifier,
      repositoryFactory: repoFactory,
      communicationRepo: commRepoA2,
    },
    commEngine2,
  );
  assert.equal(stateAfterRestart.status, 200);
  const snap = stateAfterRestart.body as { channels: { displayName: string }[] };
  assert.equal(snap.channels.length, 1);
  assert.equal(snap.channels[0].displayName, 'WhatsApp Oficial Alfa');

  // 12. Operações concorrentes sem perda de dados nem duplicação de execuções AI
  await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      upsertSupabaseLead(
        ownerAId,
        {
          id: `lead-concurrent-${i}`,
          organizationId: orgAId,
          name: `Empresa Concorrente ${i}`,
          contact: `Contacto ${i}`,
          phone: `+24492300100${i}`,
          product: 'Gestão Pro',
          stage: 'Novo lead',
          source: 'Site',
          createdAt: now + i,
          updatedAt: now + i,
          events: [],
          next: null,
        },
        orgAId,
        clientOwnerA,
      ),
    ),
  );
  const afterConcurrentLeads = await fetchSupabaseLeads(ownerAId, orgAId, clientOwnerA);
  assert.equal(afterConcurrentLeads?.length, 7);

  const [dup1, dup2] = await Promise.all([
    handlePostChat(
      {
        organizationId: orgAId,
        conversationId: chatBody.conversation.id,
        agentId: 'olhar-sales',
        mode: 'manual',
        message: 'Prepara próximos passos comerciais.',
        idempotencyKey: 'idem-concurrent-same',
      },
      {
        headers: { authorization: `Bearer ${jwtOwnerA}` },
        overrideAuthMode: 'supabase-auth',
        jwtVerifier: verifier,
        repositoryFactory: repoFactory,
        provider,
      },
    ),
    handlePostChat(
      {
        organizationId: orgAId,
        conversationId: chatBody.conversation.id,
        agentId: 'olhar-sales',
        mode: 'manual',
        message: 'Prepara próximos passos comerciais.',
        idempotencyKey: 'idem-concurrent-same',
      },
      {
        headers: { authorization: `Bearer ${jwtOwnerA}` },
        overrideAuthMode: 'supabase-auth',
        jwtVerifier: verifier,
        repositoryFactory: repoFactory,
        provider,
      },
    ),
  ]);
  assert.equal(dup1.status, 200);
  assert.equal(dup2.status, 200);
  const runsForSameKey = db.ai_agent_runs.filter(
    (r) => r.organization_id === orgAId && r.idempotency_key === 'idem-concurrent-same',
  );
  assert.equal(runsForSameKey.length, 1, 'Chave de idempotência deve impedir execuções duplicadas concorrentes');
});

test('Persistência (auditoria): ciclo CRUD, delete RLS, isolamento multi-org, org error e erros AI/Comunicação', async () => {
  const db = createRelationalPostgresSim();
  const ownerId = '55555555-5555-4555-8555-555555555555';
  const viewerId = '66666666-6666-4666-8666-666666666666';
  const otherOrgOwnerId = '88888888-8888-4888-8888-888888888888';

  registerAuthUserSim(db, {
    id: ownerId,
    email: 'owner.audit@empresa.ao',
    fullName: 'Gestor Auditoria',
  });
  registerAuthUserSim(db, {
    id: viewerId,
    email: 'viewer.audit@empresa.ao',
    fullName: 'Leitor Auditoria',
  });
  registerAuthUserSim(db, {
    id: otherOrgOwnerId,
    email: 'owner.outra@empresa.ao',
    fullName: 'Gestor Outra Org',
  });

  const ownerClient = createRlsSupabaseClient(db, ownerId);
  const viewerClient = createRlsSupabaseClient(db, viewerId);
  const otherOrgClient = createRlsSupabaseClient(db, otherOrgOwnerId);

  const ws = await ensureUserWorkspaceOrganization(
    ownerId,
    'Gestor Auditoria',
    'owner.audit@empresa.ao',
    ownerClient,
  );
  assert.ok(ws.activeOrganization);
  const orgId = ws.activeOrganization.id;

  const otherWs = await ensureUserWorkspaceOrganization(
    otherOrgOwnerId,
    'Gestor Outra Org',
    'owner.outra@empresa.ao',
    otherOrgClient,
  );
  assert.ok(otherWs.activeOrganization);
  const otherOrgId = otherWs.activeOrganization.id;
  assert.notEqual(orgId, otherOrgId);

  const invViewer = await inviteOrganizationMember(
    { organizationId: orgId, email: 'viewer.audit@empresa.ao', role: 'viewer', invitedByUserId: ownerId },
    ownerClient,
  );
  assert.equal(invViewer.ok, true);
  assert.equal((await acceptOrganizationInvitation(invViewer.token!, viewerClient)).ok, true);

  // 1-9. Ciclo CRUD completo com recarregamento (nova instância de cliente autenticado)
  const now = Date.now();
  const leadPayload = {
    id: 'lead-audit-1',
    organizationId: orgId,
    name: 'Banco Atlântico',
    contact: 'Dra. Luísa',
    phone: '+244923555666',
    product: 'Gestão Pro',
    stage: 'Novo lead' as const,
    source: 'Indicação',
    estimatedValue: 1000000,
    createdAt: now,
    updatedAt: now,
    events: [],
    next: null,
  };
  assert.equal(
    (await upsertSupabaseLead(ownerId, leadPayload, orgId, ownerClient)).ok,
    true,
  );

  // Reload após F5 (Org A vê o lead; Org B NÃO vê)
  const reloadOrgA = await fetchSupabaseLeadsResult(
    ownerId,
    orgId,
    createRlsSupabaseClient(db, ownerId),
  );
  assert.equal(reloadOrgA.error, undefined);
  assert.equal(reloadOrgA.leads?.length, 1);
  assert.equal(reloadOrgA.leads?.[0].name, 'Banco Atlântico');

  const reloadOrgB = await fetchSupabaseLeadsResult(
    otherOrgOwnerId,
    otherOrgId,
    createRlsSupabaseClient(db, otherOrgOwnerId),
  );
  assert.equal(reloadOrgB.leads?.length, 0, 'organization_id deve isolar Org A de Org B');

  const crossOrgRead = await fetchSupabaseLeadsResult(
    otherOrgOwnerId,
    orgId,
    createRlsSupabaseClient(db, otherOrgOwnerId),
  );
  assert.equal(crossOrgRead.leads?.length, 0, 'Org B não pode ler leads da Org A');

  // Edição e reload
  assert.equal(
    (
      await upsertSupabaseLead(
        ownerId,
        { ...leadPayload, stage: 'Negociação', estimatedValue: 1500000, updatedAt: now + 5000 },
        orgId,
        ownerClient,
      )
    ).ok,
    true,
  );
  const afterEdit = await fetchSupabaseLeadsResult(
    ownerId,
    orgId,
    createRlsSupabaseClient(db, ownerId),
  );
  assert.equal(afterEdit.leads?.[0].stage, 'Negociação');
  assert.equal(afterEdit.leads?.[0].estimatedValue, 1500000);

  // Viewer tenta eliminar -> deleteSupabaseLead DEVE devolver ok: false (sem no-op silencioso!)
  const viewerDel = await deleteSupabaseLead(ownerId, 'lead-audit-1', orgId, viewerClient);
  assert.equal(viewerDel.ok, false, 'Delete bloqueado por RLS não pode devolver ok: true');
  assert.equal(db.leads.length, 1, 'Lead deve continuar na base de dados');

  // Delete inexistente -> ok: false
  const missingDel = await deleteSupabaseLead(ownerId, 'lead-inexistente', orgId, ownerClient);
  assert.equal(missingDel.ok, false, 'Delete com 0 linhas afetadas deve devolver ok: false');

  // Owner elimina com sucesso -> confirmado na BD após reload
  const ownerDel = await deleteSupabaseLead(ownerId, 'lead-audit-1', orgId, ownerClient);
  assert.equal(ownerDel.ok, true);
  const afterDelete = await fetchSupabaseLeadsResult(
    ownerId,
    orgId,
    createRlsSupabaseClient(db, ownerId),
  );
  assert.equal(afterDelete.leads?.length, 0);

  // Definições isoladas por organization_id
  assert.equal(
    (
      await upsertSupabaseSettings(
        ownerId,
        {
          sellerName: 'Olhar Empresa',
          whatsappTemplate: 'Olá',
          currencySymbol: 'Kz',
          products: ['Produto A'],
          sources: ['Site'],
          theme: 'light',
        },
        orgId,
        ownerClient,
      )
    ).ok,
    true,
  );
  const settingsOrgA = await fetchSupabaseSettingsResult(ownerId, orgId, ownerClient);
  assert.equal(settingsOrgA.settings?.sellerName, 'Olhar Empresa');
  const settingsOrgB = await fetchSupabaseSettingsResult(otherOrgOwnerId, otherOrgId, otherOrgClient);
  assert.equal(settingsOrgB.settings, null);

  // fetchUserOrganizationsResult distingue erro real de "0 organizações" (evita criar org duplicada!)
  const failingOrgClient = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: async () => ({
            data: null,
            error: { code: '50000', message: 'connection timeout' },
          }),
        }),
      }),
    }),
    rpc: async () => {
      throw new Error('Não deve chamar create_organization_with_owner quando a query falha!');
    },
  } as unknown as SupabaseClient;

  const orgErrResult = await fetchUserOrganizationsResult(ownerId, failingOrgClient);
  assert.equal(orgErrResult.schemaReady, true);
  assert.equal(orgErrResult.organizations, null);
  assert.match(orgErrResult.error || '', /connection timeout/i);

  const wsOnError = await ensureUserWorkspaceOrganization(
    ownerId,
    'Gestor Auditoria',
    'owner.audit@empresa.ao',
    failingOrgClient,
  );
  assert.equal(wsOnError.activeOrganization, null);
  assert.match(wsOnError.error || '', /connection timeout/i);

  // Persistência real de agentConfigs (ai_agents) e budgetPolicy (ai_execution_policies) + hydrateStore
  db.ai_agents.push({
    id: crypto.randomUUID(),
    organization_id: orgId,
    slug: 'olhar-sales',
    name: 'Agente Vendas',
    can_receive_messages: true,
    can_send_messages: false,
    can_receive_calls: false,
    can_make_calls: false,
    can_initiate_conversations: false,
    can_work_autonomously: false,
    requires_human_approval: true,
    daily_limit: 50,
    language: 'pt-PT',
    updated_at: new Date().toISOString(),
  });

  const serviceAdmin = createRlsSupabaseClient(db, 'service-role', { isServiceRole: true });
  const commRepo = new SupabaseCommunicationRepository(ownerClient, serviceAdmin);
  await commRepo.persistAgentConfig({
    agentId: 'olhar-sales',
    organizationId: orgId,
    canReceiveMessages: true,
    canSendMessages: true,
    canReceiveCalls: true,
    canMakeCalls: false,
    canInitiateConversations: false,
    canWorkAutonomously: false,
    requiresHumanApproval: true,
    serviceHours: { timezone: 'Africa/Luanda', start: '08:00', end: '18:00', weekdays: [1, 2, 3, 4, 5] },
    dailyLimit: 75,
    language: 'pt-PT',
    personality: 'Consultivo',
    department: 'Comercial',
    assignedPhoneNumber: '+244923111000',
    updatedAt: now,
  });
  await commRepo.persistBudgetPolicy({
    organizationId: orgId,
    dailyCostLimitUsd: 12.5,
    dailyMessageLimit: 300,
    dailyCallLimit: 40,
    humanTransferPhoneE164: '+244923999888',
  });

  const freshStore = new CommunicationStore();
  assert.equal(await commRepo.hydrateStore(freshStore, orgId), true);
  const hydratedAgent = freshStore.getAgentConfig(orgId, 'olhar-sales');
  assert.equal(hydratedAgent.canSendMessages, true);
  assert.equal(hydratedAgent.dailyLimit, 75);
  assert.equal(hydratedAgent.assignedPhoneNumber, '+244923111000');
  const hydratedPolicy = freshStore.getBudgetPolicy(orgId);
  assert.equal(hydratedPolicy.dailyCostLimitUsd, 12.5);
  assert.equal(hydratedPolicy.dailyMessageLimit, 300);

  // persistAgentConfig e syncSnapshotToDb lançam erro quando Supabase devolve erro (sem silenciar)
  const failingCommClient = {
    from: () => ({
      update: () => ({
        eq: () => ({
          eq: () => ({
            select: async () => ({ data: null, error: { code: '42501', message: 'RLS denied' } }),
          }),
        }),
      }),
      upsert: async () => ({ data: null, error: { code: '23503', message: 'FK violation' } }),
    }),
  } as unknown as SupabaseClient;

  const failingRepo = new SupabaseCommunicationRepository(failingCommClient, failingCommClient);
  await assert.rejects(
    () => failingRepo.persistAgentConfig(hydratedAgent),
    /RLS denied/i,
  );
  freshStore.upsertChannel({
    id: 'ch-fail-1',
    organizationId: orgId,
    channelType: 'whatsapp',
    provider: 'twilio',
    displayName: 'Canal Teste',
    phoneNumberE164: '+244923000111',
    isActive: true,
    hasServerCredentials: false,
    updatedAt: now,
  });
  await assert.rejects(
    () => failingRepo.syncSnapshotToDb(freshStore, orgId),
    /FK violation/i,
  );
});

test('Bootstrap OLHAR CRM: bloqueia não-proprietário, evita duplicados/concorrência e valida 12 verificações pós-RPC', async () => {
  const db = createRelationalPostgresSim();
  const otherId = '77777777-7777-4777-8777-777777777777';

  registerAuthUserSim(db, {
    id: OLHAR_BOOTSTRAP_OWNER_ID,
    email: OLHAR_BOOTSTRAP_OWNER_EMAIL,
    fullName: 'Proprietário OLHAR',
  });
  registerAuthUserSim(db, {
    id: otherId,
    email: 'outro@empresa.ao',
    fullName: 'Outro Utilizador',
  });

  const makeAuthWrappedClient = (
    uid: string,
    hooks?: { onRpc?: (fnName: string, args: Record<string, unknown>) => void },
  ) => {
    const base = createRlsSupabaseClient(db, uid);
    const nineSlugs = [
      'olhar-orchestrator',
      'olhar-sales',
      'olhar-marketing',
      'olhar-support',
      'olhar-finance',
      'olhar-intelligence',
      'olhar-management',
      'olhar-prospecting',
      'olhar-automation',
    ];
    return {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: uid } } },
          error: null,
        }),
      },
      from: (table: string) => base.from(table),
      rpc: async (fnName: string, args: Record<string, unknown>) => {
        hooks?.onRpc?.(fnName, args);
        const res = await base.rpc(fnName, args);
        if (fnName === 'create_organization_with_owner' && res.data && !res.error) {
          const orgId = String(res.data);
          // Simula created_by e trigger trg_org_seed_ai da BD real (9 agentes + política padrão)
          const org = db.organizations.find((o) => o.id === orgId);
          if (org) org.created_by = uid;
          for (const slug of nineSlugs) {
            db.ai_agents.push({
              id: crypto.randomUUID(),
              organization_id: orgId,
              slug,
              name: slug,
              created_at: new Date().toISOString(),
            });
          }
        }
        return res;
      },
    } as unknown as SupabaseClient;
  };

  // 1. autoCreatePersonal: false não cria organização pessoal automaticamente
  const ownerClientNoAuto = makeAuthWrappedClient(OLHAR_BOOTSTRAP_OWNER_ID);
  const wsNoAuto = await ensureUserWorkspaceOrganization(
    OLHAR_BOOTSTRAP_OWNER_ID,
    'Proprietário OLHAR',
    OLHAR_BOOTSTRAP_OWNER_EMAIL,
    ownerClientNoAuto,
    { autoCreatePersonal: false },
  );
  assert.equal(wsNoAuto.schemaReady, true);
  assert.equal(wsNoAuto.activeOrganization, null);
  assert.equal(db.organizations.length, 0);

  // 2. Outro utilizador é bloqueado
  const otherClient = makeAuthWrappedClient(otherId);
  const deniedRes = await createAndValidateOlharOrganization(otherClient);
  assert.equal(deniedRes.ok, false);
  assert.match(deniedRes.error || '', /acesso negado/i);
  assert.equal(db.organizations.length, 0);

  // 3. Proprietário cria OLHAR CRM com concorrência (2 cliques simultâneos -> 1 chamada RPC)
  const rpcCalls: Array<{ fnName: string; args: Record<string, unknown> }> = [];
  const ownerClient = makeAuthWrappedClient(OLHAR_BOOTSTRAP_OWNER_ID, {
    onRpc: (fnName, args) => rpcCalls.push({ fnName, args }),
  });

  const [res1, res2] = await Promise.all([
    createAndValidateOlharOrganization(ownerClient),
    createAndValidateOlharOrganization(ownerClient),
  ]);
  assert.equal(rpcCalls.length, 1, 'Lock de concorrência deve executar a RPC apenas uma vez');
  assert.equal(rpcCalls[0].fnName, 'create_organization_with_owner');
  assert.deepEqual(rpcCalls[0].args, {
    p_name: 'OLHAR CRM',
    p_slug: 'olhar-crm',
    p_is_personal: false,
  });

  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(res1.organizationId, res2.organizationId);
  assert.equal(res1.checks.length, 12);
  assert.ok(res1.checks.every((c) => c.ok), `Todas as 12 verificações devem passar: ${JSON.stringify(res1.checks.filter((c) => !c.ok))}`);

  // 4. Nova tentativa após criação deteta organização existente e não chama RPC novamente
  const secondRun = await createAndValidateOlharOrganization(ownerClient);
  assert.equal(secondRun.ok, true);
  assert.equal(secondRun.alreadyExists, true);
  assert.equal(secondRun.organizationId, res1.organizationId);
  assert.equal(rpcCalls.length, 1, 'Não deve chamar RPC quando OLHAR CRM já existe');
});
