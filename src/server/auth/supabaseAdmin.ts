import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedAdmin: {
  url: string;
  keyHash: string;
  client: SupabaseClient;
} | null = null;

function assertServerRuntime(): void {
  if (typeof window !== 'undefined') {
    throw new Error(
      'Segurança: supabaseAdmin só pode ser carregado e executado no backend Node.js/Vercel.',
    );
  }
}

export function getSupabaseAdminConfig(): {
  url: string;
  serviceRoleKey: string;
} | null {
  assertServerRuntime();

  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (
    !url ||
    !serviceRoleKey ||
    url.includes('your-project-id') ||
    serviceRoleKey.includes('your-service-role-key')
  ) {
    return null;
  }

  return { url, serviceRoleKey };
}

export function isServiceRoleConfigured(): boolean {
  return getSupabaseAdminConfig() !== null;
}

/**
 * Cliente privilegiado Supabase (`service_role`).
 * REGRA DE SEGURANÇA: Usar EXCLUSIVAMENTE no servidor e APENAS após:
 *   1) Validar JWT do utilizador + organização + papel RBAC (rotas autenticadas), OU
 *   2) Validar assinatura criptográfica X-Twilio-Signature / segredo de webhook (webhooks externos).
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  assertServerRuntime();
  const cfg = getSupabaseAdminConfig();
  if (!cfg) return null;

  const keyMarker = `${cfg.serviceRoleKey.slice(0, 8)}:${cfg.serviceRoleKey.length}`;
  if (
    cachedAdmin &&
    cachedAdmin.url === cfg.url &&
    cachedAdmin.keyHash === keyMarker
  ) {
    return cachedAdmin.client;
  }

  const client = createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  cachedAdmin = {
    url: cfg.url,
    keyHash: keyMarker,
    client,
  };

  return client;
}
