// review:unreviewed

import { sql } from 'drizzle-orm';
import { boolean, check, index, jsonb, text, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { generateId } from 'shared/utils/entity-id';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import type { ConnectionConfig, LtiConnectionConfig } from '#/modules/connections/connections-schema';
import { organizationsTable } from '#/modules/organization/organization-db';

/** The party a connection trusts: an institution behind an SSO federation, or an LTI platform that launches the app. */
export const connectionKinds = ['sso', 'lti'] as const;
export type ConnectionKind = (typeof connectionKinds)[number];

/** `pending` until the institution activates the service at the federation; `disabled` rejects sign-ins. */
export const connectionStatuses = ['pending', 'active', 'disabled'] as const;

/** The unique pair of an LTI connection's issuer and client id, across tenants; `pgConstraintMap` specifies its rejection. */
export const ltiClientIdIndex = 'connections_issuer_client_id_idx';

/** A tenant's trusted identity source, outside RLS because a sign-in reads it before any transaction specifies a tenant. */
export const connectionsTable = defineTable(
  'connections',
  {
    id: uuid().primaryKey().$defaultFn(generateId),
    organizationId: uuid()
      .notNull()
      .references(() => organizationsTable.id, { onDelete: 'cascade' }),
    kind: varchar({ enum: connectionKinds }).notNull().default('sso'),
    /** The federation key in `appConfig.federations`; set on an SSO connection only. */
    federation: varchar({ length: maxLength.field }),
    /** The LTI platform's issuer; set on an LTI connection only. */
    issuer: varchar({ length: maxLength.field }),
    /** The client id the LTI platform gave the app; null on an SSO connection and on a `pending` LTI connection. */
    clientId: varchar({ length: maxLength.field }),
    /** The federation's `tenantClaim` values this institution asserts (its domains), lower case. */
    claimValues: varchar({ length: maxLength.field }).array().notNull().default([]),
    /** The institution's name from the federation's metadata feed, or the LTI platform's host. */
    name: varchar({ length: maxLength.field }).notNull(),
    status: varchar({ enum: connectionStatuses }).notNull().default('pending'),
    /** When on, an active connection admits the institution's members without an invitation. */
    jitProvisioning: boolean().notNull().default(false),
    config: jsonb().$type<ConnectionConfig>().notNull().default({}),
    /** An LTI connection's RS256 keys, encrypted for this row (`connection-key.ts`); null on an SSO connection. */
    privateJwk: text(),
    ...auditColumns(),
  },
  (table) => [
    index('connections_organization_id_idx').on(table.organizationId),
    // One SSO connection per tenant: the tenant's single organization is the target of every SSO sign-in.
    uniqueIndex('connections_organization_id_kind_idx').on(table.organizationId, table.kind).where(sql`${table.kind} = 'sso'`),
    // A launch finds its connection by issuer and client id across all tenants.
    uniqueIndex(ltiClientIdIndex).on(table.issuer, table.clientId),
    // A `pending` LTI connection holds its key but no client id until the platform responds to its registration.
    check(
      'connections_kind_check',
      sql`(${table.kind} = 'sso' AND ${table.federation} IS NOT NULL) OR (${table.kind} = 'lti' AND ${table.issuer} IS NOT NULL AND ${table.privateJwk} IS NOT NULL AND (${table.clientId} IS NOT NULL OR ${table.status} = 'pending'))`,
    ),
  ],
);

export type ConnectionModel = typeof connectionsTable.$inferSelect;
/** A connection without its private key: a response never carries the key. */
export type ServedConnection = Omit<ConnectionModel, 'privateJwk'>;
export type InsertConnectionModel = typeof connectionsTable.$inferInsert;

/** An LTI connection with its issuer, client id and LTI config present. */
export interface LtiConnection extends ConnectionModel {
  kind: 'lti';
  issuer: string;
  clientId: string;
  config: LtiConnectionConfig;
}

/** Whether a row is a registered LTI connection with its config; a `pending` LTI connection has no client id. */
export const isLtiConnection = <T extends ServedConnection>(row: T): row is T & Pick<LtiConnection, 'kind' | 'issuer' | 'clientId' | 'config'> =>
  row.kind === 'lti' && row.issuer !== null && row.clientId !== null && row.config.jwksUri !== undefined;
