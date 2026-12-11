// review status:unreviewed

import { eq } from 'drizzle-orm';
import { appConfig } from 'shared';
import { baseDb as db } from '#/db/db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { decryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { findTotp } from '#/modules/auth/flows/totps/totps-queries';
import { defaultAdminUser } from './fixtures';

/**
 * Prints the seeded admin's passkeys and authenticator app as the `.env` lines the `factors` seed reads on every later
 * seed. The passkey line holds public keys alone. Refuses outside development.
 *
 * Usage: pnpm --filter backend admin-factors:export
 */
if (appConfig.mode !== 'development') {
  console.error(`Refusing to export the admin's factors in ${appConfig.mode} mode.`);
  process.exit(1);
}

const passkeys = await db
  .select({ credentialId: passkeysTable.credentialId, publicKey: passkeysTable.publicKey })
  .from(passkeysTable)
  .where(eq(passkeysTable.userId, defaultAdminUser.id))
  .orderBy(passkeysTable.createdAt);
const totp = await findTotp({ var: { db } }, { userId: defaultAdminUser.id });

if (!passkeys.length && !totp) {
  console.error('The seeded admin holds no passkey or authenticator app: set one up in account settings first.');
  process.exit(1);
}

if (passkeys.length) console.info(`DEV_ADMIN_PASSKEYS=${passkeys.map(({ credentialId, publicKey }) => `${credentialId}:${publicKey}`).join(',')}`);
if (totp) console.info(`DEV_ADMIN_TOTP_SECRET=${decryptTotpSecret(totp.secret)}`);
process.exit(0);
