// review status:unreviewed

import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { connectionPublicJwks } from '#/modules/auth/flows/lti/helpers/connection-key';
import { findConnectionById } from '#/modules/connections/connections-queries';

const dbCtx = { var: { db: baseDb } };

/**
 * The public halves of an LTI connection's own keys, also while the connection awaits its platform's answer.
 * @throws AppError 404 `not_found` for an unknown or deleted LTI connection id, or a connection without a key.
 */
export async function getLtiKeySetOp(connectionId: string) {
  const connection = await findConnectionById(dbCtx, { id: connectionId });
  const keys = connection?.kind === 'lti' ? connectionPublicJwks(connection) : [];
  if (!keys.length) throw new AppError(404, 'not_found', 'info', { meta: { resource: 'ltiKeySet' } });
  return { keys };
}
