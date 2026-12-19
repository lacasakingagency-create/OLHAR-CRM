import { handlePostChat } from '../../src/server/ai/httpRouter.js';
import {
  runVercelEndpoint,
  type VercelRequestLike,
  type VercelResponseLike,
} from '../../src/server/ai/vercelAdapter.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers, signal }) =>
    handlePostChat(req.body, { headers, signal }),
  );
}
