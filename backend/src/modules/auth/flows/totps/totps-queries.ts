// review status:unreviewed

import { and, eq, isNull, lt, or } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { encryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';

/** The account's authenticator app, with its secret still encrypted; undefined when the account has none. */
export const findTotp = async (ctx: DbContext, { userId }: { userId: string }) => {
  const rows = await ctx.var.db
    .select({ secret: totpsTable.secret, createdAt: totpsTable.createdAt, lastUsedStep: totpsTable.lastUsedStep })
    .from(totpsTable)
    .where(eq(totpsTable.userId, userId))
    .limit(1);
  return rows.at(0);
};

interface InsertTotpOpts {
  userId: string;
  secret: string;
  /** The time step of the code that confirmed the setup. */
  lastUsedStep: number;
}

/**
 * Stores the account's authenticator app, its Base32 secret encrypted at rest.
 * @returns The stored row's id; undefined when the account holds an app already, e.g. from a concurrent setup.
 */
export const insertTotp = async (ctx: DbContext, { userId, secret, lastUsedStep }: InsertTotpOpts) => {
  const rows = await ctx.var.db
    .insert(totpsTable)
    .values({ userId, secret: encryptTotpSecret(secret), lastUsedStep })
    .onConflictDoNothing({ target: totpsTable.userId })
    .returning({ id: totpsTable.id });
  return rows.at(0);
};

/**
 * Moves the account's last used step forward to `step`; undefined when `step` or a later step was used already.
 * Of two concurrent checks of one code, exactly one moves the step.
 */
export const updateTotpLastUsedStep = async (ctx: DbContext, { userId, step }: { userId: string; step: number }) => {
  const rows = await ctx.var.db
    .update(totpsTable)
    .set({ lastUsedStep: step })
    .where(and(eq(totpsTable.userId, userId), or(isNull(totpsTable.lastUsedStep), lt(totpsTable.lastUsedStep, step))))
    .returning({ id: totpsTable.id });
  return rows.at(0);
};

/** Deletes the account's authenticator app; undefined when it holds none. */
export const deleteTotp = async (ctx: DbContext, { userId }: { userId: string }) => {
  const rows = await ctx.var.db.delete(totpsTable).where(eq(totpsTable.userId, userId)).returning({ id: totpsTable.id });
  return rows.at(0);
};
