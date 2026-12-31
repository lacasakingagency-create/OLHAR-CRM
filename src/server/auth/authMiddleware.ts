import { createClient } from '@supabase/supabase-js';
import { IsolatedOrgContext } from '../../features/ai/types/ai.js';
import { sharedIsolatedTestRepo } from '../ai/isolatedTestStore.js';
import { sharedLiveWorkspaceRepo } from '../ai/liveWorkspaceStore.js';
import type { AiPersistenceRepository } from '../ai/supabaseContracts.js';
import { SupabaseAiRepository } from '../ai/supabaseRepository.js';

export type RuntimeEnvironmentMode =
  | 'live-workspace'
  | 'supabase-auth'
  | 'isolated-test';

export interface RequestAuthContext {
  authMode: RuntimeEnvironmentMode;
  authenticatedUserId: string;
  organizationId: string;
  orgContext: IsolatedOrgContext;
  repository: AiPersistenceRepository;
  userJwt?: string;
}

export interface AuthMiddlewareFailure {
  ok: false;
  status: number;
  error: string;
  code: string;
}

export interface AuthMiddlewareSuccess {
  ok: true;
  context: RequestAuthContext;
}

export type AuthVerificationResult =
  | AuthMiddlewareSuccess
  | AuthMiddlewareFailure;

export interface JwtVerifier {
  verifyUserJwt(jwt: string): Promise<{ id: string; email?: string } | null>;
}

export function redactSensitiveText(input: string): string {
  return input
    .replace(/sk-ant-[a-zA-Z0-9_-]{12,}/g, '[REDACTED_ANTHROPIC_KEY]')
    .replace(/sk-[a-zA-Z0-9_-]{12,}/g, '[REDACTED_OPENAI_KEY]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[REDACTED_JWT]');
}

export function extractBearerToken(
  headers?: Record<string, string | string[] | undefined>,
): string | null {
  if (!headers) return null;
  const raw =
    headers.authorization ??
    headers.Authorization ??
    headers['x-supabase-auth'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || typeof value !== 'string') return null;
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function getSupabaseServerConfig(): {
  url: string;
  anonKey: string;
} | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (
    !url ||
    !anonKey ||
    url.includes('your-project-id') ||
    anonKey.includes('your-supabase-anon-key')
  ) {
    return null;
  }
  return { url, anonKey };
}

export function isSupabaseAuthRequired(envModeOverride?: RuntimeEnvironmentMode): boolean {
  if (envModeOverride === 'supabase-auth') return true;
  if (envModeOverride === 'isolated-test' || envModeOverride === 'live-workspace') {
    return false;
  }
  if (process.env.OLHAR_AI_REQUIRE_AUTH === 'true') return true;
  if (process.env.OLHAR_AI_MODE === 'production') return true;
  if (process.env.OLHAR_AI_MODE === 'isolated-test') return false;
  return getSupabaseServerConfig() !== null;
}

export function createSupabaseJwtVerifier(config: {
  url: string;
  anonKey: string;
}): JwtVerifier {
  const authClient = createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return {
    async verifyUserJwt(jwt: string) {
      const { data, error } = await authClient.auth.getUser(jwt);
      if (error || !data?.user) return null;
      return {
        id: data.user.id,
        email: data.user.email ?? undefined,
      };
    },
  };
}

export async function verifyServerRequestAuth(params: {
  headers?: Record<string, string | string[] | undefined>;
  requestedOrganizationId?: string;
  requestedUserId?: string;
  overrideMode?: RuntimeEnvironmentMode;
  jwtVerifier?: JwtVerifier;
  repositoryFactory?: (jwt: string) => AiPersistenceRepository;
  fallbackTestRepo?: AiPersistenceRepository;
}): Promise<AuthVerificationResult> {
  const bearer = extractBearerToken(params.headers);
  const requireSupabaseAuth = isSupabaseAuthRequired(params.overrideMode);

  if (requireSupabaseAuth) {
    if (!bearer) {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_TOKEN_REQUIRED',
        error:
          'Autenticação obrigatória: envie um token Bearer válido do Supabase Auth.',
      };
    }

    const supaCfg = getSupabaseServerConfig();
    const verifier =
      params.jwtVerifier ||
      (supaCfg ? createSupabaseJwtVerifier(supaCfg) : null);

    if (!verifier) {
      return {
        ok: false,
        status: 500,
        code: 'AUTH_CONFIG_MISSING',
        error:
          'Configuração de autenticação Supabase incompleta no servidor.',
      };
    }

    let verifiedUser: { id: string; email?: string } | null = null;
    try {
      verifiedUser = await verifier.verifyUserJwt(bearer);
    } catch {
      return {
        ok: false,
        status: 401,
        code: 'AUTH_VERIFICATION_FAILED',
        error: 'Não foi possível validar o token de sessão.',
      };
    }

    if (!verifiedUser) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_OR_EXPIRED_JWT',
        error: 'Sessão inválida ou expirada. Inicie sessão novamente.',
      };
    }

    const effectiveOrgId =
      params.requestedOrganizationId || `user-${verifiedUser.id}`;

    const repo = params.repositoryFactory
      ? params.repositoryFactory(bearer)
      : supaCfg
        ? SupabaseAiRepository.createForUserJwt({
            supabaseUrl: supaCfg.url,
            supabaseAnonKey: supaCfg.anonKey,
            userJwt: bearer,
          })
        : null;

    if (!repo) {
      return {
        ok: false,
        status: 500,
        code: 'REPOSITORY_UNAVAILABLE',
        error: 'Repositório Supabase indisponível no servidor.',
      };
    }

    try {
      // Nunca confia no userId do browser: usa sempre verifiedUser.id do JWT
      const orgContext = await repo.resolveOrgContext(
        effectiveOrgId,
        verifiedUser.id,
      );
      if (!orgContext) {
        return {
          ok: false,
          status: 403,
          code: 'ORG_MEMBERSHIP_REQUIRED',
          error:
            'Acesso negado: utilizador autenticado não pertence ativamente a esta organização.',
        };
      }

      return {
        ok: true,
        context: {
          authMode: 'supabase-auth',
          authenticatedUserId: verifiedUser.id,
          organizationId: orgContext.organizationId,
          orgContext,
          repository: repo,
          userJwt: bearer,
        },
      };
    } catch (err) {
      return {
        ok: false,
        status: 503,
        code: 'SUPABASE_UNAVAILABLE',
        error: redactSensitiveText(
          err instanceof Error
            ? err.message
            : 'Erro ao validar organização no Supabase.',
        ),
      };
    }
  }

  if (bearer && bearer.split('.').length !== 3) {
    return {
      ok: false,
      status: 401,
      code: 'MALFORMED_TOKEN',
      error: 'Token Bearer malformado.',
    };
  }

  const useIsolatedFixtures =
    params.overrideMode === 'isolated-test' ||
    Boolean(params.fallbackTestRepo) ||
    process.env.OLHAR_AI_MODE === 'isolated-test';

  if (useIsolatedFixtures) {
    const testRepo = params.fallbackTestRepo || sharedIsolatedTestRepo;
    const orgId = params.requestedOrganizationId || 'org-test-alfa';
    const userId = params.requestedUserId || 'user-test-owner-alfa';
    const orgContext = await testRepo.resolveOrgContext(orgId, userId);
    if (!orgContext) {
      return {
        ok: false,
        status: 403,
        code: 'ORG_ACCESS_DENIED',
        error: 'Acesso negado: utilizador não pertence à organização selecionada.',
      };
    }

    return {
      ok: true,
      context: {
        authMode: 'isolated-test',
        authenticatedUserId: userId,
        organizationId: orgId,
        orgContext,
        repository: testRepo,
      },
    };
  }

  // Modo ativo em tempo real (Live Workspace sincronizado com OLHAR CRM)
  const liveRepo = sharedLiveWorkspaceRepo;
  const userId = params.requestedUserId || 'local-owner';
  const orgId = params.requestedOrganizationId || `user-${userId}`;
  const orgContext = await liveRepo.resolveOrgContext(orgId, userId);

  if (!orgContext) {
    return {
      ok: false,
      status: 403,
      code: 'ORG_ACCESS_DENIED',
      error: 'Acesso negado ao workspace selecionado.',
    };
  }

  return {
    ok: true,
    context: {
      authMode: 'live-workspace',
      authenticatedUserId: userId,
      organizationId: orgId,
      orgContext,
      repository: liveRepo,
    },
  };
}

export function isAllowedOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
): boolean {
  if (!originHeader) return true; // Pedidos same-origin ou server-to-server sem Origin
  try {
    const originUrl = new URL(originHeader);
    if (hostHeader && originUrl.host === hostHeader) return true;
    const appUrl = process.env.APP_URL?.trim();
    if (appUrl && appUrl !== 'MY_APP_URL') {
      const configured = new URL(appUrl);
      if (originUrl.origin === configured.origin) return true;
    }
    if (
      originUrl.hostname === 'localhost' ||
      originUrl.hostname === '127.0.0.1'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function buildAuthenticatedCorsHeaders(
  originHeader: string | undefined,
  hostHeader: string | undefined,
): Record<string, string> {
  if (!originHeader || !isAllowedOrigin(originHeader, hostHeader)) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': originHeader,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
  };
}

export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private readonly maxHits: number;
  private readonly windowMs: number;

  constructor(maxHits = 30, windowMs = 60_000) {
    this.maxHits = maxHits;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    const recent = (this.hits.get(key) || []).filter((t) => t > cutoff);
    if (recent.length >= this.maxHits) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - now) / 1000),
      );
      this.hits.set(key, recent);
      return { allowed: false, retryAfterSeconds };
    }
    recent.push(now);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  reset(): void {
    this.hits.clear();
  }
}

export const sharedHttpRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
