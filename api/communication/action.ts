import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';
import { handlePostCommunicationUnifiedAction } from '../../src/server/communication/communicationRouter.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers }) =>
    handlePostCommunicationUnifiedAction(req.body, { headers }),
  );
}
