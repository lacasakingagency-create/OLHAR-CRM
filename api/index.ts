import type {
  VercelRequestLike,
  VercelResponseLike,
} from '../src/server/ai/vercelAdapter.js';
import { dispatchVercelApiRequest } from '../src/server/router/apiDispatcher.js';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await dispatchVercelApiRequest(req, res);
}
