import pc from 'picocolors';
import { appConfig } from 'shared';
import { getSeedDb } from '#/db/db';
import { env } from '#/env';
import { setMockContext } from '#/mocks';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { emailsTable } from '#/modules/user/emails-db';
import { usersTable } from '#/modules/user/user-db';
import { mockAdmin, mockEmail } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { checkMark, durationSuffix } from '#/utils/console';
import { defaultAdminUser } from '../fixtures';
import type { SeedScript } from '../types';

// UUIDs get a '00000000-' prefix and nanoids a 'gen-' prefix
setMockContext('script');

const isProduction = appConfig.mode === 'production';

// Seed scripts use admin connection for privileged operations
const db = getSeedDb();

const isUserSeeded = async () => {
  const usersInTable = await db.select().from(usersTable).limit(1);

  return usersInTable.length > 0;
};

/**
 * Seeds an admin user while the users table is empty.
 * In production a missing `ADMIN_EMAIL` fails the migrate companion: production is never left without an admin.
 */
export const initSeed = async () => {
  const startedAt = performance.now();
  if (isProduction && !env.ADMIN_EMAIL) {
    throw new Error('ADMIN_EMAIL is required for production seeding.');
  }

  const adminEmail = env.ADMIN_EMAIL ?? defaultAdminUser.email;

  if (await isUserSeeded()) return console.warn('Users table is not empty → skip seeding');

  const adminId = isProduction ? undefined : defaultAdminUser.id;
  const adminRecord = mockAdmin(adminId, adminEmail);

  const [adminUser] = await insertUsers({ var: { db } }, { users: [adminRecord], onConflictDoNothing: true });

  await db.insert(systemRolesTable).values({ userId: adminUser.id, role: 'admin' }).onConflictDoNothing();

  const emailRecord = mockEmail(adminUser);
  await db.insert(emailsTable).values(emailRecord).onConflictDoNothing();

  console.info(
    ` \n${checkMark} Created admin user with email ${pc.bold(pc.greenBright(adminUser.email))}: use magic link by email to sign in${durationSuffix(startedAt)}\n `,
  );
};

export const seedConfig: SeedScript = { name: 'init', run: initSeed, allowProduction: true };
