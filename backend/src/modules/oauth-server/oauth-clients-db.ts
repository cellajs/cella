// review:unreviewed

import { sql } from 'drizzle-orm';
import { check, jsonb, uuid, varchar } from 'drizzle-orm/pg-core';
import { type AccessScope, accessScopes } from 'shared';
import { auditColumns } from '#/db/utils/audit-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable, enumListCheck } from '#/db/utils/define-table';
import type { LtiToolConfig } from '#/modules/lti-platform/lti-platform-schema';
import { organizationsTable } from '#/modules/organization/organization-db';

/** Pre-registered OAuth clients and tenant-scoped LTI tool registrations (identified by non-null `ltiToolConfig`). */
export const oauthClientsTable = defineTable(
  'oauth_clients',
  {
    /** Opaque `client_id` for registered apps (CIMD clients use HTTPS URLs and are not stored). */
    id: varchar({ length: maxLength.field }).primaryKey(),
    name: varchar({ length: maxLength.field }).notNull(),
    /** SHA-256 of the client secret; null for public clients (PKCE only). */
    secretHash: varchar({ length: maxLength.field }),
    redirectUris: jsonb().$type<string[]>().notNull().default([]),
    logoUri: varchar({ length: maxLength.url }),
    /** Organization owning an LTI registration; null for global OAuth apps. */
    organizationId: uuid().references(() => organizationsTable.id, { onDelete: 'cascade' }),
    /** LTI tool JWKS URL for verifying `private_key_jwt` token assertions. */
    jwksUri: varchar({ length: maxLength.url }),
    /** LTI tool OIDC login initiation URL. */
    initiateLoginUri: varchar({ length: maxLength.url }),
    ltiToolConfig: jsonb().$type<LtiToolConfig>(),
    /** Supported access scopes requested at LTI registration (upper bound on admin grants); empty for a global OAuth app. */
    requestedScopes: varchar().$type<AccessScope>().array().notNull().default([]),
    ...auditColumns(),
  },
  (table) => [
    enumListCheck('oauth_clients_requested_scopes_check', table.requestedScopes, accessScopes.all),
    // Require LTI config, login URI, and JWKS URI together for LTI registrations.
    check(
      'oauth_clients_lti_check',
      sql`(${table.ltiToolConfig} IS NULL) = (${table.initiateLoginUri} IS NULL) AND (${table.ltiToolConfig} IS NULL OR ${table.jwksUri} IS NOT NULL)`,
    ),
  ],
);
