import {
  runVercelEndpoint,
  VercelRequestLike,
  VercelResponseLike,
} from '../../src/server/ai/vercelAdapter';
import { handleGetCommunicationState } from '../../src/server/communication/communicationRouter';

function pickParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'GET', ({ headers }) =>
    handleGetCommunicationState(
      {
        organizationId: pickParam(req.query?.organizationId),
        userId: pickParam(req.query?.userId),
        productScope: pickParam(req.query?.productScope),
        agentId: pickParam(req.query?.agentId),
        channelType: pickParam(req.query?.channelType),
        period: pickParam(req.query?.period),
      },
      { headers },
    ),
  );
}
