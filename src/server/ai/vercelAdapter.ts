import type { IncomingMessage, ServerResponse } from 'http';
import {
  buildAuthenticatedCorsHeaders,
  isAllowedOrigin,
  redactSensitiveText,
} from '../auth/authMiddleware.js';
import type { ApiResponseShape } from './httpRouter.js';

export type VercelRequestLike = IncomingMessage & {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[]>;
  headers: Record<string, string | string[] | undefined>;
};

export type VercelResponseLike = ServerResponse & {
  status: (code: number) => {
    json: (data: unknown) => void;
    end?: () => void;
  };
  setHeader: (name: string, value: string) => void;
};

export type VercelHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export async function runVercelEndpoint(
  req: VercelRequestLike,
  res: VercelResponseLike,
  allowedMethod: VercelHttpMethod | VercelHttpMethod[],
  handler: (ctx: {
    headers: Record<string, string | string[] | undefined>;
    signal: AbortSignal;
  }) => Promise<ApiResponseShape> | ApiResponseShape,
): Promise<void> {
  const originHeader =
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const hostHeader =
    typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host']
      : typeof req.headers.host === 'string'
        ? req.headers.host
        : undefined;

  if (!isAllowedOrigin(originHeader, hostHeader)) {
    res.status(403).json({ error: 'Origem não autorizada.' });
    return;
  }

  const corsHeaders = buildAuthenticatedCorsHeaders(originHeader, hostHeader);
  for (const [key, val] of Object.entries(corsHeaders)) {
    res.setHeader(key, val);
  }

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const allowedList = Array.isArray(allowedMethod) ? allowedMethod : [allowedMethod];
  if (req.method && !allowedList.includes(req.method as VercelHttpMethod)) {
    res.status(405).json({ error: `Método ${req.method} não permitido.` });
    return;
  }

  const controller = new AbortController();
  if (typeof res.on === 'function') {
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
  }

  let result: ApiResponseShape;
  try {
    result = await handler({
      headers: req.headers,
      signal: controller.signal,
    });
  } catch (err) {
    const rawMsg =
      err instanceof Error ? err.message : 'Erro interno inesperado no servidor.';
    const safeMsg = redactSensitiveText(rawMsg);
    console.error('[vercelAdapter] Erro não tratado no endpoint:', safeMsg);
    if (!res.headersSent && !res.writableEnded) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(500).json({
        error: `Erro interno do servidor: ${safeMsg}`,
        code: 'INTERNAL_SERVER_ERROR',
      });
    }
    return;
  }

  if (result.headers) {
    for (const [k, v] of Object.entries(result.headers)) {
      res.setHeader(k, v);
    }
  }

  if (!res.headersSent && !res.writableEnded) {
    if (typeof result.rawBody === 'string') {
      res.statusCode = result.status;
      res.end(result.rawBody);
    } else {
      res.status(result.status).json(result.body);
    }
  }
}
