// review:unreviewed

import { boolean, index, jsonb, text, uuid, varchar } from 'drizzle-orm/pg-core';
import { appConfig, type UserFlags } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { writerColumn } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { UserId } from '#/db/utils/ids';
import { timestampColumns } from '#/db/utils/timestamp-columns';
import { actorsTable } from '#/modules/actors/actors-db';

/** Each user's id is an `actors` row of kind `user`, which `insertUsers` inserts before the user row. */
export const usersTable = defineTable(
  'users',
  {
    createdAt: timestampColumns.createdAt,
    id: uuid()
      .primaryKey()
      .$defaultFn(generateId)
      .references(() => actorsTable.id, { onDelete: 'cascade' })
      .$type<UserId>(),
    entityType: varchar({ enum: ['user'] })
      .notNull()
      .default('user'),
    name: varchar({ length: maxLength.field }).notNull(),
    description: text(),
    slug: varchar({ length: maxLength.field }).unique().notNull(),
    thumbnailUrl: varchar({ length: maxLength.url }),
    bannerUrl: varchar({ length: maxLength.url }),
    email: varchar({ length: maxLength.field }).notNull().unique(),
    mfaRequired: boolean().notNull().default(false),
    givenName: varchar({ length: maxLength.field }),
    familyName: varchar({ length: maxLength.field }),
    languageCode: varchar({ enum: appConfig.languageCodes }).notNull().default(appConfig.defaultLanguageCode),
    newsletter: boolean().notNull().default(false),
    /** `system` follows the browser's `prefers-contrast`; `more` forces more non-text contrast. */
    contrast: varchar({ enum: ['system', 'more'] })
      .notNull()
      .default('system'),
    /** Stored sparse and merged over `appConfig.defaultUserFlags` by `userSelect`: a new flag needs no backfill. */
    userFlags: jsonb().$type<Partial<UserFlags>>().notNull().default({}),
    updatedAt: timestampColumns.updatedAt,
    /** The user, a system admin or a service acting for them; no `createdBy`: a user is created by a sign-up. */
    updatedBy: writerColumn(),
  },
  (table) => [
    // Plain, read backward for a descending list: `.desc()` would emit NULLS LAST, which `ORDER BY ... DESC` cannot use.
    index('users_name_index').on(table.name),
    index('users_created_at_index').on(table.createdAt),
  ],
);

export type UserModel = typeof usersTable.$inferSelect;
export type InsertUserModel = typeof usersTable.$inferInsert;
