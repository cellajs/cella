// review:unreviewed

import { uuid, varchar } from 'drizzle-orm/pg-core';
import { type AccessScope, accessScopes, hierarchy, nonEmpty } from 'shared';
import { auditColumns, writerColumn } from '#/db/utils/audit-columns';
import { defineTable, enumListCheck } from '#/db/utils/define-table';
import type { ServiceAccountId } from '#/db/utils/ids';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';

/** The personal fields an admin may release to an LTI tool in a launch. */
export const ltiReleasableFields = ['name', 'email', 'picture'] as const;

export type LtiReleasableField = (typeof ltiReleasableFields)[number];

/**
 * An LTI tool's installation: an auth table outside RLS, like the service account it extends.
 * The service account's status decides whether the installation may act.
 */
export const ltiInstallationsTable = defineTable(
  'lti_installations',
  {
    serviceAccountId: uuid()
      .primaryKey()
      .references(() => serviceAccountsTable.id, { onDelete: 'cascade' })
      .$type<ServiceAccountId>(),
    /** Empty until an approval releases some; never more than the LTI tool asked for. */
    releasedFields: varchar({ enum: ltiReleasableFields }).array().notNull().default([]),
    /** Set by an admin, never beyond what the registration asked for; a token's scopes are read here at every request. */
    grantedScopes: varchar().$type<AccessScope>().array().notNull().default([]),
    /** Empty until an admin allows some; only types that hold tabs count (`holdsLtiTabs`). */
    channelTypes: varchar({ enum: nonEmpty(hierarchy.channelTypes) })
      .array()
      .notNull()
      .default([]),
    /** A record only: the account leaving `pending` is what approves. */
    approvedAt: isoTimestamp(),
    approvedBy: writerColumn(),
    ...auditColumns(),
  },
  (table) => [enumListCheck('lti_installations_granted_scopes_check', table.grantedScopes, accessScopes.all)],
);

export type LtiInstallationModel = typeof ltiInstallationsTable.$inferSelect;
