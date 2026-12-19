import { handleGetAuditLogs } from '../../src/server/ai/httpRouter.js';
import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'GET', ({ headers }) =>
    handleGetAuditLogs(
      {
        organizationId:
          typeof req.query?.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query?.userId === 'string' ? req.query.userId : undefined,
      },
      { headers },
    ),
  );
}
