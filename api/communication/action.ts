import {
  runVercelEndpoint,
  VercelRequestLike,
  VercelResponseLike,
} from '../../src/server/ai/vercelAdapter';
import { handlePostCommunicationUnifiedAction } from '../../src/server/communication/communicationRouter';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers }) =>
    handlePostCommunicationUnifiedAction(req.body, { headers }),
  );
}
