// review status:unreviewed

import { type AnyColumn, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { usersTable } from '#/modules/user/user-db';

/**
 * Boolean SQL for a held passkey and TOTP.
 * Pass a user id column only for a where clause, where it renders with its table; a user id parameter works anywhere.
 */
export const heldFactorsSql = (userId: string | AnyColumn) => ({
  passkey: sql<boolean>`exists (select 1 from ${passkeysTable} where ${passkeysTable.userId} = ${userId})`,
  totp: sql<boolean>`exists (select 1 from ${totpsTable} where ${totpsTable.userId} = ${userId})`,
});

/**
 * The second factors the user holds and whether MFA is on; `mfaRequired` is null for a user that is gone.
 * Inside `mfaFactorRules.locked`, pass the context it hands over: the read must see the change made there.
 */
export const findHeldFactors = async (ctx: DbContext, { userId }: { userId: string }) => {
  const held = heldFactorsSql(userId);
  const { rows } = await ctx.var.db.execute<{ mfaRequired: boolean | null; passkey: boolean; totp: boolean }>(sql`
    select (select ${usersTable.mfaRequired} from ${usersTable} where ${usersTable.id} = ${userId}) as "mfaRequired",
      ${held.passkey} as passkey,
      ${held.totp} as totp`);
  return rows[0];
};
