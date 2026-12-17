import type { IncomingMessage, ServerResponse } from 'http';
import {
  buildAuthenticatedCorsHeaders,
  isAllowedOrigin,
} from '../auth/authMiddleware';
import { ApiResponseShape } from './httpRouter';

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

export async function runVercelEndpoint(
  req: VercelRequestLike,
  res: VercelResponseLike,
  allowedMethod: 'GET' | 'POST' | ('GET' | 'POST')[],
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
  if (req.method && !allowedList.includes(req.method as 'GET' | 'POST')) {
    res.status(405).json({ error: `Método ${req.method} não permitido.` });
    return;
  }

  const controller = new AbortController();
  if (typeof res.on === 'function') {
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
  }

  const result = await handler({
    headers: req.headers,
    signal: controller.signal,
  });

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
