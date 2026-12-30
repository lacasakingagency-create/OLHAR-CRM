import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';
import { handlePostPortalAction } from '../../src/server/goals/goalsRouter.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers }) =>
    handlePostPortalAction(req.body, { headers }),
  );
}
