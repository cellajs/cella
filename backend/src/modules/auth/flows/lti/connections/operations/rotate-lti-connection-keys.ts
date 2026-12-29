// review:unreviewed

import { baseDb } from '#/db/db';
import { advanceConnectionKeys } from '#/modules/auth/flows/lti/connections/helpers/connection-key';
import { isLtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById, findKeyedLtiConnectionIds, lockConnection, updateConnectionKeys } from '#/modules/connections/connections-queries';
import { log } from '#/utils/logger';

/**
 * Rotates one LTI connection's keys when a step is due, with the row locked from read to write.
 * A published next key is never replaced: of two rotations at once, the second finds no step due.
 */
const rotateConnectionKeys = (id: string) =>
  baseDb.transaction(async (tx) => {
    const ctx = { var: { db: tx } };
    if (!(await lockConnection(ctx, { id }))) return;
    const connection = await findConnectionById(ctx, { id });
    if (!connection || !isLtiConnection(connection)) return;
    const privateJwk = await advanceConnectionKeys(connection);
    if (!privateJwk) return;
    await updateConnectionKeys(ctx, { id, privateJwk });
    log.info('LTI connection keys rotated', { connectionId: id });
  });

/** Rotates the keys of every registered LTI connection; a connection whose rotation fails is logged, the rest go on. */
export async function rotateLtiConnectionKeys() {
  for (const id of await findKeyedLtiConnectionIds({ var: { db: baseDb } })) {
    await rotateConnectionKeys(id).catch((err: unknown) => log.error('LTI connection key rotation failed', { connectionId: id, err }));
  }
}
