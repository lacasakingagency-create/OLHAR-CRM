import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';
import { handleGetPortalOverview } from '../../src/server/goals/goalsRouter.js';

function pickParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'GET', ({ headers }) =>
    handleGetPortalOverview(
      {
        organizationId: pickParam(req.query?.organizationId),
        userId: pickParam(req.query?.userId),
      },
      { headers },
    ),
  );
}
