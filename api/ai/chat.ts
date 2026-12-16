import { handlePostChat } from '../../src/server/ai/httpRouter';
import {
  runVercelEndpoint,
  VercelRequestLike,
  VercelResponseLike,
} from '../../src/server/ai/vercelAdapter';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'POST', ({ headers, signal }) =>
    handlePostChat(req.body, { headers, signal }),
  );
}
