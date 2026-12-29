// review:unreviewed

import { baseDb } from '#/db/db';
import { reencryptConnectionKeys } from '#/modules/auth/flows/lti/connections/helpers/connection-key';
import { reencryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { findTotpSecrets, replaceTotpUnderFirstKey } from '#/modules/auth/flows/totps/totps-queries';
import { findConnectionById, findConnectionKeys, lockConnection, updateConnectionKeys } from '#/modules/connections/connections-queries';
import { reencryptSigningKeys } from '#/modules/oauth-server/keystore';
import { listsOlderDataKeys } from '#/utils/data-encryption';
import { log } from '#/utils/logger';

const pageSize = 500;

const ctx = { var: { db: baseDb } };

/** What a run did: values now under the first data key, and values it could not rewrite. */
interface Tally {
  rewritten: number;
  failed: number;
}

const rewriteTotp = (id: string) => baseDb.transaction(async (tx) => Number(await replaceTotpUnderFirstKey({ var: { db: tx } }, { id })));

/** Rewrites one connection's keys with the row locked from read to write, as a key rotation holds it. */
const rewriteConnection = (id: string) =>
  baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    if (!(await lockConnection(txCtx, { id }))) return 0;
    const connection = await findConnectionById(txCtx, { id });
    const privateJwk = connection && reencryptConnectionKeys(connection);
    if (!privateJwk) return 0;
    await updateConnectionKeys(txCtx, { id, privateJwk });
    return 1;
  });

/**
 * Encrypts every stored value again under the first data key, while `DATA_ENCRYPTION_KEY` lists more than one:
 * signing keys, authenticator app secrets and LTI connection keys. A page token is not stored and expires by itself.
 * An operator drops the older keys after a run logged that every stored value is under the first key.
 * @throws After every value was tried, when one was not rewritten: the jobs health shows a failed run.
 */
export async function reencryptStoredValues(): Promise<void> {
  if (!listsOlderDataKeys) return;
  const tally: Tally = { rewritten: 0, failed: 0 };

  await count(tally, { table: 'signing_keys' }, reencryptSigningKeys);

  let afterId: string | undefined;
  do {
    const page = await findTotpSecrets(ctx, { afterId, limit: pageSize });
    for (const { id, secret } of page) {
      await count(tally, { table: 'totps', id }, async () => (reencryptTotpSecret(secret) === null ? 0 : rewriteTotp(id)));
    }
    afterId = page.length === pageSize ? page.at(-1)?.id : undefined;
  } while (afterId);

  for (const connection of await findConnectionKeys(ctx)) {
    const { id } = connection;
    await count(tally, { table: 'connections', id }, async () => (reencryptConnectionKeys(connection) === null ? 0 : rewriteConnection(id)));
  }

  if (tally.failed > 0) throw new Error(`Data keys: ${tally.failed} stored values were not rewritten under the first key`);
  if (tally.rewritten > 0) log.info('Data keys: rewrote stored values', { runRewrite: tally.rewritten });
  else log.info('Data keys: every stored value is under the first key');
}

/** Runs one rewrite and counts its result; a failure is logged and the run goes on. */
async function count(tally: Tally, stored: { table: string; id?: string }, rewrite: () => Promise<number>) {
  try {
    tally.rewritten += await rewrite();
  } catch (err) {
    tally.failed++;
    log.error('Data keys: a stored value was not rewritten', { ...stored, err });
  }
}
