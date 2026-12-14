// review:unreviewed

import { eq, getColumns, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { appConfig, type UserFlags } from 'shared';
import type { UserId } from '#/db/utils/ids';
import { actorsTable } from '#/modules/actors/actors-db';
import { emailsTable } from '#/modules/user/emails-db';
import { type UserModel, usersTable } from '#/modules/user/user-db';
import { userBaseSchema } from '#/schemas/user-schema-base';
import { pick } from '#/utils/pick';

/** User with the actor times its `actors` row holds and its userFlags merged with the defaults. */
export interface UserWithActorTimes extends UserModel {
  userFlags: UserFlags;
  lastSeenAt: string | null;
  lastSignInAt: string | null;
}

/** User as the API serves it: the proven address or null, `isAnonymous`, and no `updatedBy`. */
export interface ServedUser extends Omit<UserWithActorTimes, 'email' | 'updatedBy'> {
  email: string | null;
  isAnonymous: boolean;
}

/** Joins the user's `actors` row; every query that selects `userSelect` or `memberSelect` needs it. */
export const userActorJoin = eq(actorsTable.id, usersTable.id);

/** True for a user (the `userId` column) with a proven address; an anonymous account has none. */
export const hasProvenEmail = (userId: AnyPgColumn<{ data: UserId }>): SQL =>
  sql`EXISTS (SELECT 1 FROM ${emailsTable} WHERE ${emailsTable.userId} = ${userId})`;

/** The proven address, else null: an anonymous account's placeholder address never leaves the server. */
const provenEmail = sql<string | null>`CASE WHEN ${hasProvenEmail(usersTable.id)} THEN ${usersTable.email} END`;

const isAnonymous = sql<boolean>`NOT ${hasProvenEmail(usersTable.id)}`;

const { userFlags: _userFlags, ...userColumns } = getColumns(usersTable);

/** The user row for the server's own flows (a sign-in, an email), with the address as stored. */
export const userSelect = {
  ...userColumns,
  userFlags: sql<UserFlags>`${JSON.stringify(appConfig.defaultUserFlags)}::jsonb || ${usersTable.userFlags}`,
  lastSeenAt: actorsTable.lastSeenAt,
  lastSignInAt: actorsTable.lastSignInAt,
};

const { updatedBy: _updatedBy, ...servedUserColumns } = userSelect;

/** `userSelect` as the API serves a full user: the proven address or null, `isAnonymous`, and no `updatedBy`. */
export const servedUserSelect = { ...servedUserColumns, email: provenEmail, isAnonymous };

/** Sort key for "last seen": never-seen users sort as oldest, since a plain DESC puts nulls first in Postgres. */
export const lastSeenOrder = sql`COALESCE(${actorsTable.lastSeenAt}, '-infinity')`;

const userBaseSelect = pick(getColumns(usersTable), Object.keys(userBaseSchema.shape) as (keyof typeof userBaseSchema.shape)[]);

/** Columns a cross-tenant read or member list may serve: base fields, the proven address and `lastSeenAt`. */
export const memberSelect = { ...userBaseSelect, email: provenEmail, lastSeenAt: actorsTable.lastSeenAt };
