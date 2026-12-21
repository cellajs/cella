// review:unreviewed

import { and, eq, getColumns, lt, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { passkeyChallengesTable } from '#/modules/auth/flows/passkeys/passkey-challenges-db';
import { type InsertPasskeyModel, passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { getIsoDate } from '#/utils/iso-date';
import { pick } from '#/utils/pick';

/** Columns a response carries of a passkey: not the credential, its counter or what only another authenticator would read. */
const {
  credentialId: _credentialId,
  publicKey: _publicKey,
  counter: _counter,
  transports: _transports,
  aaguid: _aaguid,
  attestationFormat: _attestationFormat,
  backupEligible: _backupEligible,
  backupState: _backupState,
  userHandle: _userHandle,
  ...passkeyColumns
} = getColumns(passkeysTable);

/** Credential ids and transports of the user's passkeys. */
export const findPasskeyCredentialsByUser = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db
    .select({ credentialId: passkeysTable.credentialId, transports: passkeysTable.transports })
    .from(passkeysTable)
    .where(eq(passkeysTable.userId, userId));

/** The user's passkeys as a response carries them. */
export const findPasskeysByUser = async (ctx: DbContext, { userId }: { userId: string }) =>
  ctx.var.db.select(passkeyColumns).from(passkeysTable).where(eq(passkeysTable.userId, userId));

interface FindPasskeyByCredentialIdOpts {
  credentialId: string;
  /** The account the passkey must belong to; any account when omitted. */
  userId?: string;
}

/** Returns the passkey for a credential id, including public key and counter: never return in an HTTP response. */
export const findPasskeyByCredentialId = async (ctx: DbContext, { credentialId, userId }: FindPasskeyByCredentialIdOpts) => {
  const rows = await ctx.var.db
    .select()
    .from(passkeysTable)
    .where(and(eq(passkeysTable.credentialId, credentialId), userId ? eq(passkeysTable.userId, userId) : undefined))
    .limit(1);
  return rows.at(0);
};

/** Stores a passkey, returning its response columns; undefined when any account holds its credential id. */
export const insertPasskey = async (ctx: DbContext, { values }: { values: InsertPasskeyModel }) => {
  const rows = await ctx.var.db
    .insert(passkeysTable)
    .values(values)
    .onConflictDoNothing({ target: passkeysTable.credentialId })
    .returning(passkeyColumns);
  return rows.at(0);
};

interface UpdatePasskeyCounterOpts {
  id: string;
  counter: number;
  /** The handle the assertion reports; stored only when the passkey has none. */
  userHandle?: string;
}

/**
 * Stores the counter and the moment of use only when the counter advances or stays 0; undefined otherwise.
 * Of two concurrent assertions from a cloned authenticator, one fails.
 */
export const updatePasskeyCounter = async (ctx: DbContext, { id, counter, userHandle }: UpdatePasskeyCounterOpts) => {
  const counterAdvances = counter > 0 ? lt(passkeysTable.counter, counter) : eq(passkeysTable.counter, 0);
  const rows = await ctx.var.db
    .update(passkeysTable)
    .set({ counter, lastUsedAt: getIsoDate(), ...(userHandle && { userHandle: sql`coalesce(${passkeysTable.userHandle}, ${userHandle})` }) })
    .where(and(eq(passkeysTable.id, id), counterAdvances))
    .returning({ id: passkeysTable.id });
  return rows.at(0);
};

/** Deletes every passkey of the user; returns the number removed. */
export const deletePasskeysByUser = async (ctx: DbContext, { userId }: { userId: string }) => {
  const deleted = await ctx.var.db.delete(passkeysTable).where(eq(passkeysTable.userId, userId)).returning({ id: passkeysTable.id });
  return deleted.length;
};

/** Deletes the user's passkey with this id; undefined when the user holds none by that id. */
export const deletePasskey = async (ctx: DbContext, { userId, id }: { userId: string; id: string }) => {
  const rows = await ctx.var.db
    .delete(passkeysTable)
    .where(and(eq(passkeysTable.userId, userId), eq(passkeysTable.id, id)))
    .returning({ id: passkeysTable.id, nameOnDevice: passkeysTable.nameOnDevice });
  return rows.at(0);
};

/** Stores a passkey challenge handed out to a browser. */
export const insertPasskeyChallenge = async (ctx: DbContext, { values }: { values: typeof passkeyChallengesTable.$inferInsert }) => {
  await ctx.var.db.insert(passkeyChallengesTable).values(values);
};

/** Takes a passkey challenge out of play; returns what it was issued for, or undefined when it does not exist. */
export const deletePasskeyChallenge = async (ctx: DbContext, { challengeHash }: { challengeHash: string }) => {
  const rows = await ctx.var.db
    .delete(passkeyChallengesTable)
    .where(eq(passkeyChallengesTable.challengeHash, challengeHash))
    .returning(pick(passkeyChallengesTable, ['purpose', 'userId', 'expiresAt']));
  return rows.at(0);
};
