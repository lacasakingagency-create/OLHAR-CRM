import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  acceptOrganizationInvitation,
  createWorkspaceOrganization,
  ensureUserWorkspaceOrganization,
  fetchOrganizationMembers,
  fetchSupabaseActivities,
  fetchSupabaseAppointments,
  fetchSupabaseClients,
  fetchSupabaseLeads,
  fetchSupabaseSettings,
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
  ai_execution_policies: TableRow[];
  ai_agent_assignments: TableRow[];
  ai_conversations: TableRow[];
  ai_messages: TableRow[];
  ai_agent_runs: TableRow[];
  ai_audit_logs: TableRow[];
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
    ai_execution_policies: [],
    ai_agent_assignments: [],
    ai_conversations: [],
    ai_messages: [],
    ai_agent_runs: [],
    ai_audit_logs: [],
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
      phone: null,
      default_organization_id: null,
      preferred_language: 'pt-PT',
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  return `jwt.${Buffer.from(user.id).toString('base64url')}.sig`;
}

function createRlsSupabaseClient(db: SimDatabase, authUid: string): SupabaseClient {
  const getMember = (orgId: unknown) =>
    db.organization_members.find(
      (m) =>
        m.organization_id === orgId &&
        m.user_id === authUid &&
        m.status === 'active',
    );

  const canReadRow = (table: string, row: TableRow): boolean => {
    if (table === 'profiles') return row.id === authUid;
    if (table === 'organizations') return Boolean(getMember(row.id));
    if (table === 'organization_members') {
      return row.user_id === authUid || Boolean(getMember(row.organization_id));
    }
    if (table === 'organization_invitations') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    return Boolean(getMember(row.organization_id));
  };

  const canWriteRow = (table: string, row: TableRow): boolean => {
    if (table === 'profiles') return row.id === authUid;
    if (table === 'organization_invitations') {
      const m = getMember(row.organization_id);
      return Boolean(m && (m.role === 'owner' || m.role === 'admin'));
    }
    if (table === 'organization_members') {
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
        const updater = {
          eq(col: string, val: unknown) {
            uFilters.push((r) => r[col] === val);
            return updater;
          },
          then<TResult1 = unknown>(
            onfulfilled?: (v: { data: TableRow[] | null; error: { code: string; message: string } | null }) => TResult1,
          ) {
            const rows = getRows(table);
            for (let i = 0; i < rows.length; i += 1) {
              if (uFilters.every((fn) => fn(rows[i]))) {
                if (!canWriteRow(table, rows[i])) {
                  return Promise.resolve({
                    data: null,
                    error: { code: '42501', message: 'RLS violation on update' },
                  }).then(onfulfilled as never);
                }
                rows[i] = { ...rows[i], ...patch };
              }
            }
            return Promise.resolve({ data: [], error: null }).then(onfulfilled as never);
          },
        };
        return updater;
      },
      delete() {
        const dFilters: ((r: TableRow) => boolean)[] = [];
        const deleter = {
          eq(col: string, val: unknown) {
            dFilters.push((r) => r[col] === val);
            return deleter;
          },
          then<TResult1 = unknown>(
            onfulfilled?: (v: { data: null; error: null }) => TResult1,
          ) {
            const ref = getRows(table);
            const kept = ref.filter(
              (r) => !(canWriteRow(table, r) && dFilters.every((fn) => fn(r))),
            );
            ref.length = 0;
            ref.push(...kept);
            return Promise.resolve({ data: null, error: null }).then(onfulfilled as never);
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
          product_scope: String(args.p_product_scope || 'olhar-crm'),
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

      if (fnName === 'accept_organization_invitation') {
        const token = String(args.p_token || '');
        const inv = db.organization_invitations.find(
          (i) => i.token === token && i.status === 'pending',
        );
        if (!inv) {
          return { data: null, error: { code: 'P0001', message: 'Convite inválido ou expirado' } };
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
        return { data: orgId, error: null };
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

  const orgBCreate = await createWorkspaceOrganization({ name: 'Empresa Beta Lda', productScope: 'olhar-crm' }, clientOwnerB);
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

  // 7. Histórico dos agentes AI
  const repoFactory = (jwt: string) => {
    const uid = Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8');
    return new SupabaseAiRepository(createRlsSupabaseClient(db, uid));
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
  const commRepoA1 = new SupabaseCommunicationRepository(clientOwnerA);

  const saveChannelRes = await handlePostCommunicationUnifiedAction(
    {
      actionType: 'config',
      kind: 'channel',
      organizationId: orgAId,
      productScope: 'olhar-crm',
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
  const commRepoA2 = new SupabaseCommunicationRepository(createRlsSupabaseClient(db, ownerAId));
  const stateAfterRestart = await handleGetCommunicationState(
    { organizationId: orgAId, productScope: 'olhar-crm' },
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
