import { handleGetConversations } from '../../src/server/ai/httpRouter';
import {
  runVercelEndpoint,
  VercelRequestLike,
  VercelResponseLike,
} from '../../src/server/ai/vercelAdapter';

export default async function handler(
  req: VercelRequestLike,
  res: VercelResponseLike,
) {
  await runVercelEndpoint(req, res, 'GET', ({ headers }) =>
    handleGetConversations(
      {
        organizationId:
          typeof req.query?.organizationId === 'string'
            ? req.query.organizationId
            : undefined,
        userId:
          typeof req.query?.userId === 'string' ? req.query.userId : undefined,
        conversationId:
          typeof req.query?.conversationId === 'string'
            ? req.query.conversationId
            : undefined,
      },
      { headers },
    ),
  );
}
