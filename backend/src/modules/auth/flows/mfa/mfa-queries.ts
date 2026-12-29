// review:unreviewed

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
  hasPasskey: sql<boolean>`exists (select 1 from ${passkeysTable} where ${passkeysTable.userId} = ${userId})`,
  hasTotp: sql<boolean>`exists (select 1 from ${totpsTable} where ${totpsTable.userId} = ${userId})`,
});

/**
 * The second factors the user holds and whether MFA is on; `mfaRequired` is null for a user that is gone.
 * Inside `mfaFactorRules.locked`, pass the context it hands over: the read must see the change made there.
 */
export async function findHeldFactors(ctx: DbContext, { userId }: { userId: string }) {
  const held = heldFactorsSql(userId);
  const { rows } = await ctx.var.db.execute<{ mfaRequired: boolean | null; hasPasskey: boolean; hasTotp: boolean }>(sql`
    select (select ${usersTable.mfaRequired} from ${usersTable} where ${usersTable.id} = ${userId}) as "mfaRequired",
      ${held.hasPasskey} as "hasPasskey",
      ${held.hasTotp} as "hasTotp"`);
  return rows[0];
}
