import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  ApiResponseShape,
  handleGetAgents,
  handleGetAuditLogs,
  handleGetContext,
  handleGetConversations,
  handleGetHealth,
  handlePostChat,
  handlePostSpeak,
  handlePostTranscribe,
} from './src/server/ai/httpRouter';
import {
  buildAuthenticatedCorsHeaders,
  isAllowedOrigin,
} from './src/server/auth/authMiddleware';

function sendApiResponse(res: express.Response, out: ApiResponseShape): void {
  if (out.headers) {
    for (const [k, v] of Object.entries(out.headers)) {
      res.setHeader(k, v);
    }
  }
  if (!res.headersSent) {
    res.status(out.status).json(out.body);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '6mb' }));

  app.use('/api', (req, res, next) => {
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
      res.status(204).end();
      return;
    }

    next();
  });

  app.get('/api/health', (_req, res) => {
    sendApiResponse(res, handleGetHealth());
  });

  app.get('/api/ai/agents', (_req, res) => {
    sendApiResponse(res, handleGetAgents());
  });

  app.get('/api/ai/context', async (req, res) => {
    const orgId =
      typeof req.query.organizationId === 'string'
        ? req.query.organizationId
        : undefined;
    const userId =
      typeof req.query.userId === 'string' ? req.query.userId : undefined;
    const out = await handleGetContext(orgId, userId, {
      headers: req.headers,
    });
    sendApiResponse(res, out);
  });

  app.get('/api/ai/conversations', async (req, res) => {
    const out = await handleGetConversations(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
        conversationId:
          typeof req.query.conversationId === 'string'
            ? req.query.conversationId
            : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.get('/api/ai/audit', async (req, res) => {
    const out = await handleGetAuditLogs(
      {
        organizationId:
          typeof req.query.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query.userId === 'string' ? req.query.userId : undefined,
      },
      { headers: req.headers },
    );
    sendApiResponse(res, out);
  });

  app.post('/api/ai/chat', async (req, res) => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const out = await handlePostChat(req.body, {
      headers: req.headers,
      signal: controller.signal,
    });
    sendApiResponse(res, out);
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    const out = await handlePostTranscribe(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  app.post('/api/ai/speak', async (req, res) => {
    const out = await handlePostSpeak(req.body, { headers: req.headers });
    sendApiResponse(res, out);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build dist/ não encontrado.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`OLHAR CRM + AI server listening on port ${port}`);
  });
}

void startServer();
