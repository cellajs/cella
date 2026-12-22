// review:unreviewed

import { index, jsonb, primaryKey, varchar } from 'drizzle-orm/pg-core';
import type { AdapterPayload } from 'oidc-provider';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { isoTimestamp, timestampColumns } from '#/db/utils/timestamp-columns';

/** `node-oidc-provider`'s adapter store, one row per model instance, pruned by the nightly retention run. */
export const oidcPayloadsTable = defineTable(
  'oidc_payloads',
  {
    id: varchar({ length: maxLength.field }).notNull(),
    type: varchar({ length: 64 }).notNull(),
    payload: jsonb().$type<AdapterPayload>().notNull(),
    grantId: varchar({ length: maxLength.field }),
    /** Consenting user id indexed outside the JSON payload for grant listing and revocation. */
    accountId: varchar({ length: maxLength.field }),
    uid: varchar({ length: maxLength.field }),
    expiresAt: isoTimestamp(),
    consumedAt: isoTimestamp(),
    createdAt: timestampColumns.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.type, table.id] }),
    index('oidc_payloads_grant_id_idx').on(table.grantId),
    index('oidc_payloads_account_id_idx').on(table.accountId),
    index('oidc_payloads_uid_idx').on(table.uid),
    index('oidc_payloads_expires_at_idx').on(table.expiresAt),
  ],
);
