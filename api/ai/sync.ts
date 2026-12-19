import { handlePostSyncContext } from '../../src/server/ai/httpRouter.js';
import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers }) =>
    handlePostSyncContext(req.body, { headers }),
  );
}
