// review:unreviewed

import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { connectionPublicJwks } from '#/modules/auth/flows/lti/connections/helpers/connection-key';
import { findConnectionById } from '#/modules/connections/connections-queries';

const dbCtx = { var: { db: baseDb } };

/**
 * Returns the public halves of an LTI connection's keys, including while awaiting the platform's registration response.
 * @throws AppError 404 `not_found` for an unknown or deleted LTI connection id, or a connection without a key.
 */
export async function getLtiKeySetOp(connectionId: string) {
  const connection = await findConnectionById(dbCtx, { id: connectionId });
  const keys = connection?.kind === 'lti' ? connectionPublicJwks(connection) : [];
  if (!keys.length) throw new AppError(404, 'not_found', 'info', { meta: { resource: 'ltiKeySet' } });
  return { keys };
}
