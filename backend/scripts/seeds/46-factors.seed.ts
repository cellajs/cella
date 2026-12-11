// review status:unreviewed

import { getRandomValues } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import pc from 'picocolors';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { getSeedDb } from '#/db/db';
import { env } from '#/env';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { encryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { usersTable } from '#/modules/user/user-db';
import { updateUserMfa } from '#/modules/user/user-queries';
import { encodeBase32 } from '#/utils/base32';
import { checkMark, durationSuffix } from '#/utils/console';
import { defaultAdminUser, defaultAgentUser } from '../fixtures';
import type { SeedScript } from '../types';

const db = getSeedDb();

/**
 * Gives the seeded system admins the second factor their system role counts only with, in development and test. The
 * admin gets the passkeys and the authenticator app of `DEV_ADMIN_PASSKEYS` and `DEV_ADMIN_TOTP_SECRET`, whose secret
 * replaces one set up by hand, and with both set its MFA is on. A passkey answers for the host `localhost` and a code
 * depends on its secret alone: the developer's own serve every reseed and every app on this machine. The agent user
 * gets an authenticator app whose secret nobody keeps, and `session:mint` signs it in with that factor.
 * `pnpm seed factors` brings a database seeded before it up to date.
 */
export const factorsSeed = async () => {
  const startedAt = performance.now();
  if (appConfig.mode !== 'development' && appConfig.mode !== 'test') return console.info(`Skipping seed "factors": ${appConfig.mode} mode.`);

  const seeded = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(inArray(usersTable.id, [defaultAdminUser.id, defaultAgentUser.id]));
  const present = new Set(seeded.map(({ id }) => id));

  if (present.has(defaultAdminUser.id)) {
    const passkeys = env.DEV_ADMIN_PASSKEYS?.split(',').map((pair) => pair.split(':')) ?? [];
    for (const [credentialId, publicKey] of passkeys) {
      const values = { userId: defaultAdminUser.id, credentialId, publicKey, nameOnDevice: 'DEV_ADMIN_PASSKEYS' };
      await db.insert(passkeysTable).values(values).onConflictDoNothing();
    }

    const totpSecret = env.DEV_ADMIN_TOTP_SECRET;
    if (totpSecret) {
      // A stored secret is immutable: the one in .env takes the place of the row
      await db.delete(totpsTable).where(eq(totpsTable.userId, defaultAdminUser.id));
      await db.insert(totpsTable).values({ userId: defaultAdminUser.id, secret: encryptTotpSecret(totpSecret) });
    }

    // The account's own switch takes both factors, of methods this app has enabled
    const mfaOn = passkeys.length > 0 && !!totpSecret && isAuthMethodEnabled('passkey') && isAuthMethodEnabled('totp');
    if (mfaOn) await updateUserMfa({ var: { db } }, { id: defaultAdminUser.id, mfaRequired: true });

    const held = [passkeys.length && `${passkeys.length} ${passkeys.length === 1 ? 'passkey' : 'passkeys'}`, totpSecret && 'an authenticator app'];
    const fromEnv = held.filter(Boolean).join(' and ');
    if (fromEnv) console.info(`${checkMark} Admin holds ${fromEnv} from .env${mfaOn ? ', with MFA on' : ''}`);
    else console.info(`Admin holds no factor from .env: the system panel opens once it holds one (${pc.bold('DEV_ADMIN_PASSKEYS')} in .env.example)`);
  }

  if (present.has(defaultAgentUser.id)) {
    const secret = encryptTotpSecret(encodeBase32(getRandomValues(new Uint8Array(20))));
    await db.insert(totpsTable).values({ userId: defaultAgentUser.id, secret }).onConflictDoNothing();
    console.info(`${checkMark} Agent user ${pc.bold(defaultAgentUser.email)} holds an authenticator app${durationSuffix(startedAt)}`);
  }
};

export const seedConfig: SeedScript = { name: 'factors', run: factorsSeed };
