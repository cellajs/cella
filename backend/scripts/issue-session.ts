// review:unreviewed

import { and, eq, not } from 'drizzle-orm';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { baseDb } from '#/db/db';
import { authCookieName, sealAuthCookie } from '#/modules/auth/core/helpers/cookie';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { activeSessionWhere } from '#/modules/auth/core/sessions/sessions-queries';
import { countingFactorMethods, stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
import { findHeldFactors } from '#/modules/auth/flows/mfa/mfa-queries';
import { emailsTable } from '#/modules/user/emails-db';
import { generateHashedToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';

/**
 * Issues a session for a local user and prints its signed cookie: a hand-built cookie never authenticates.
 * A held passkey or authenticator app stamps the session as an MFA sign-in does: with the printed step-up cookie, it
 * proves that factor for the step-up window.
 */
const [email, hoursArg] = process.argv.slice(2);

if (appConfig.mode !== 'development' && appConfig.mode !== 'test') {
  console.error(`Will not issue a session in ${appConfig.mode} mode.`);
  process.exit(1);
}
if (!email) {
  console.error('Usage: pnpm --filter backend session:issue <email> [hours]');
  process.exit(1);
}

const [owner] = await baseDb.select({ userId: emailsTable.userId }).from(emailsTable).where(eq(emailsTable.email, email));
if (!owner) {
  console.error(`No user holds ${email}.`);
  process.exit(1);
}

// The user's sessions list shows an issued row; the name tells it apart from their own browsers
const deviceName = 'session:issue';
const now = getIsoDate();

// Ended sessions of earlier runs would otherwise fill the user's sessions list for the retention period
await baseDb
  .delete(sessionsTable)
  .where(and(eq(sessionsTable.userId, owner.userId), eq(sessionsTable.deviceName, deviceName), not(activeSessionWhere(now))));

const hours = Number(hoursArg ?? 24);
const { raw: sessionSecret, hash: secretHash } = generateHashedToken();
const { hasPasskey, hasTotp } = await findHeldFactors({ var: { db: baseDb } }, { userId: owner.userId });
const held = { passkey: hasPasskey, totp: hasTotp };
const factor = countingFactorMethods().find((method) => held[method]);
const stepUp = factor ? generateHashedToken() : null;

await baseDb.insert(sessionsTable).values({
  id: generateId(),
  secretHash,
  userId: owner.userId,
  deviceName,
  kind: factor ? 'mfa' : 'regular',
  authMethod: 'magic',
  createdAt: now,
  expiresAt: new Date(Date.now() + hours * 60 * 60 * 1000).toISOString(),
  steppedUpAt: factor ? now : null,
  steppedUpVia: factor ?? null,
  steppedUpSecretHash: stepUp?.hash ?? null,
});

const value = encodeURIComponent(sealAuthCookie('session', sessionSecret, hours * 60 * 60));
console.info(`${authCookieName('session')}=${value}`);
if (stepUp) {
  const stepUpValue = encodeURIComponent(sealAuthCookie('session-step-up', stepUp.raw, stepUpWindow.seconds()));
  console.info(`${authCookieName('session-step-up')}=${stepUpValue}`);
}
console.info(`\ncurl ${appConfig.apiUrl}/me -H 'cookie: ${authCookieName('session')}=${value}'`);
process.exit(0);
