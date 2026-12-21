// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { maxLength } from '#/db/utils/constraints';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { federationKeySchema } from '#/modules/auth/core';
import { connectionKinds, connectionStatuses, connectionsTable } from '#/modules/connections/connections-db';
import { mockConnectionResponse } from '#/modules/connections/connections-mocks';
import { tenantOnlyParamSchema, tenantOrgParamSchema, validDomainSchema, validIdSchema, validNameSchema } from '#/schemas';
import { auditShape } from '#/schemas/entity-base';

const idpEntityIdSchema = z.string().min(1).max(maxLength.field);

/** A single IdP entity id skips the federation's picker. */
const ssoConnectionConfigSchema = z.object({
  idpEntityIds: z.array(idpEntityIdSchema).optional().describe('Institution IdP entity IDs passed as `login_hint`.'),
});

const platformUrlSchema = z.string().max(maxLength.url);

/** An LTI connection's protocol part: the platform's endpoints from its configuration. */
const ltiConnectionConfigSchema = z.object({
  authorizationEndpoint: platformUrlSchema.describe('Platform OIDC authorization endpoint used for LTI login.'),
  tokenEndpoint: platformUrlSchema.describe('Platform token endpoint used for LTI Advantage services.'),
  authorizationServer: platformUrlSchema
    .optional()
    .describe('Expected token audience when the platform specifies one distinct from `tokenEndpoint`.'),
  jwksUri: platformUrlSchema.describe('Platform JWKS URL used to verify signed launches.'),
  pageOrigin: platformUrlSchema
    .optional()
    .describe(
      'Platform page origin allowed to frame LTI login and launch pages alongside `authorizationEndpoint` (such as Canvas account domain), or omitted if none.',
    ),
  productFamilyCode: z.string().max(maxLength.field).describe('Platform product identifier, such as `canvas` or `moodle`.'),
  version: z.string().max(maxLength.field).describe('Platform version string.'),
});

export type LtiConnectionConfig = z.infer<typeof ltiConnectionConfigSchema>;
type SsoConnectionConfig = z.infer<typeof ssoConnectionConfigSchema>;

/** An SSO or an LTI config, each with the other's members typed absent: reading a member needs no narrowing. */
export type ConnectionConfig =
  | (SsoConnectionConfig & { [K in keyof LtiConnectionConfig]?: never })
  | (LtiConnectionConfig & { [K in keyof SsoConnectionConfig]?: never });

export const connectionSchema = z
  .object({
    ...createSelectSchema(connectionsTable, {
      kind: z.enum(connectionKinds),
      status: z.enum(connectionStatuses),
      claimValues: z.array(z.string()),
      // LTI first: the SSO shape has only optional members and would also match an LTI config.
      config: z.union([ltiConnectionConfigSchema, ssoConnectionConfigSchema]),
    }).shape,
    ...auditShape,
  })
  .openapi('Connection', {
    description:
      'Trust relationship between a tenant and an external identity provider: an SSO federation institution (`sso`) or a registered LTI platform (`lti`). System admins manage SSO connections per tenant (`pending` until activated at the federation); organization admins register LTI connections.',
    example: mockConnectionResponse(),
    'x-tags': schemaTags('data', 'connections', 'cella'),
  });

/** The path of one connection of a tenant. */
export const connectionParamSchema = tenantOnlyParamSchema.extend({ connectionId: validIdSchema });

/** The path of one connection of an organization's tenant. */
export const organizationConnectionParamSchema = tenantOrgParamSchema.extend({ connectionId: validIdSchema });

export const ltiRegistrationLinkSchema = z.object({
  url: z.string().describe('Registration URL to paste into the LTI platform Dynamic Registration flow.'),
  expiresAt: z.string().describe('Timestamp when the registration link expires if unused.'),
});

export const createConnectionBodySchema = z.object({
  federation: federationKeySchema,
  name: validNameSchema.describe('Institution display name as listed in the federation metadata.'),
  claimValues: z
    .array(validDomainSchema)
    .min(1)
    .max(20)
    .describe('Institution domains asserted in the federation tenant claim; sign-in must match one of them.'),
  idpEntityIds: z.array(idpEntityIdSchema).min(1).max(10).describe('Institution IdP entity IDs passed as `login_hint`.'),
  status: z.enum(connectionStatuses).optional(),
  jitProvisioning: z.boolean().optional().describe('Allow institution members to join without an invitation; disabled by default.'),
});

export const updateConnectionBodySchema = createConnectionBodySchema.omit({ federation: true }).partial();
