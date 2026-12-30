import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';
import { handleGetGoalsState } from '../../src/server/goals/goalsRouter.js';

function pickParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'GET', ({ headers }) =>
    handleGetGoalsState(
      {
        organizationId: pickParam(req.query?.organizationId),
        userId: pickParam(req.query?.userId),
        periodStart: pickParam(req.query?.periodStart),
        periodEnd: pickParam(req.query?.periodEnd),
        companyId: pickParam(req.query?.companyId),
        branchId: pickParam(req.query?.branchId),
        departmentId: pickParam(req.query?.departmentId),
        teamId: pickParam(req.query?.teamId),
        sellerUserId: pickParam(req.query?.sellerUserId),
      },
      { headers },
    ),
  );
}
