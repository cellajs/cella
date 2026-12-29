// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/schema-tags';
import { maxLength } from '#/db/utils/constraints';
import { createSelectSchema, describeFields } from '#/db/utils/drizzle-schema';
import { fetchableUrlSchema, isFetchableUrl } from '#/lib/guarded-fetch';
import { canvasMembers, lisRoleUri, ltiPlatformConfigurationMember } from '#/lib/lti-vocabulary';
import { mockLtiConnectionResponse } from '#/modules/auth/auth-mocks';
import { ltiConnectionIssues, ltiContextsTable } from '#/modules/auth/flows/lti/lti-contexts-db';
import { connectionStatuses } from '#/modules/connections/connections-db';
import { connectionSchema } from '#/modules/connections/connections-schema';
import {
  booleanTransformSchema,
  orderByQuerySchema,
  organizationParamSchema,
  pageQuerySchema,
  validDomainSchema,
  validIdSchema,
  validUuidSchema,
} from '#/schemas';
import { channelBaseSchema } from '#/schemas/entity-base';

/** What a platform opens the registration link with. */
export const ltiRegisterQuerySchema = z.object({
  link: z.string().max(maxLength.field).describe('One-use registration link token created by an organization admin.'),
  openid_configuration: z.string().max(maxLength.url).describe('URL of the LTI platform OpenID configuration document.'),
  registration_token: z.string().max(maxLength.url).optional().describe('Platform-issued token authenticating the registration request.'),
});

/** An LTI id of a person, a deployment, a context or a resource link (LTI Core 1.3, section 5). */
export const ltiIdSchema = z.string().min(1).max(255);

/** A profile claim, kept only when it fits a column; a longer or empty one is dropped. */
export const profileClaimSchema = z.string().min(1).max(maxLength.field).optional().catch(undefined);

/** What a platform releases of a person, in a launch and in a member list alike. */
export const ltiPersonClaimsSchema = z.object({
  name: profileClaimSchema,
  given_name: profileClaimSchema,
  family_name: profileClaimSchema,
  email: profileClaimSchema,
});

/** A person's LIS roles, each as its full URI. */
export const ltiRolesSchema = z
  .array(z.string().max(maxLength.url))
  .max(100)
  .transform((roles) => roles.map(lisRoleUri));

const memberListSchema = z.array(z.string().max(maxLength.field)).max(100);

/** A platform's OpenID configuration with the members the spec requires; unknown members are dropped. */
export const ltiPlatformConfigurationSchema = z.object({
  issuer: z.string().max(maxLength.field).refine(isFetchableUrl),
  authorization_endpoint: fetchableUrlSchema,
  registration_endpoint: fetchableUrlSchema,
  jwks_uri: fetchableUrlSchema,
  token_endpoint: fetchableUrlSchema,
  authorization_server: z.string().max(maxLength.url).optional(),
  token_endpoint_auth_methods_supported: memberListSchema,
  token_endpoint_auth_signing_alg_values_supported: memberListSchema,
  scopes_supported: memberListSchema,
  response_types_supported: memberListSchema,
  subject_types_supported: memberListSchema,
  id_token_signing_alg_values_supported: memberListSchema,
  claims_supported: memberListSchema,
  [ltiPlatformConfigurationMember]: z.object({
    product_family_code: z.string().max(maxLength.field),
    version: z.string().max(maxLength.field),
    messages_supported: z.array(z.object({ type: z.string().max(maxLength.field) })).max(100),
    // The domain goes into a page's `frame-ancestors`: anything other than a bare host is rejected.
    [canvasMembers.accountDomain]: validDomainSchema.optional(),
  }),
});

export type LtiPlatformConfiguration = z.infer<typeof ltiPlatformConfigurationSchema>;

/** The platform's registration response: the client id assigned to the app. */
export const ltiRegistrationResponseSchema = z.object({ client_id: z.string().min(1).max(maxLength.field) });

/** An opaque value a platform hands over, such as a login or message hint; Canvas's message hint is a signed token. */
const platformValueSchema = z.string().max(4096).optional();

/** Login initiation params (Security Framework 1.1, 5.1.1.1); the login handler rejects missing fields. */
export const ltiLoginParamsSchema = z.object({
  iss: z.string().max(maxLength.field).optional().describe('LTI platform issuer identifier.'),
  login_hint: platformValueSchema.describe('Opaque user hint from the platform, echoed in the authentication request.'),
  target_link_uri: z.string().max(maxLength.url).optional().describe('Target URL the platform intends to launch.'),
  lti_message_hint: platformValueSchema.describe('Opaque launch hint from the platform, echoed in the authentication request.'),
  lti_deployment_id: z.string().max(maxLength.field).optional().describe('LTI deployment identifier for the launch.'),
  client_id: z
    .string()
    .max(maxLength.field)
    .optional()
    .describe('Client ID assigned by the platform; required when an issuer has multiple registrations.'),
  lti_storage_target: z.string().max(maxLength.field).optional().describe('Target frame that responds to platform storage messages.'),
});

/** What a platform posts to the launch URL (Security Framework 1.1, 5.1.1.3): an ID token, or an error. */
export const ltiLaunchFormSchema = z.object({
  /** A few kilobytes, more with many custom parameters. */
  id_token: z
    .string()
    .max(32 * 1024)
    .optional()
    .describe('Signed LTI launch ID token.'),
  state: z.string().max(maxLength.url).optional().describe('State parameter sent in the login initiation request.'),
  error: z
    .string()
    .max(maxLength.field)
    .optional()
    .describe('OAuth error code returned when the platform rejects the launch instead of sending an ID token.'),
  error_description: z.string().max(maxLength.url).optional(),
});

/** What the launch page posts to the finish route: the platform's launch, and the value the frame kept for it. */
export const ltiFinishFormSchema = ltiLaunchFormSchema
  .pick({ id_token: true, state: true })
  .extend({ storage_value: z.string().max(maxLength.field).optional() });

/** The one-use code a finished launch hands the embedded page, to redeem for its session token. */
export const ltiHandoffBodySchema = z.object({ code: z.string().max(maxLength.field) });

/** The embedded session's token, which the page keeps in memory and sends as `X-Embedded-Session`. */
export const ltiHandoffResponseSchema = z.object({ token: z.string() });

/** The path of one LTI connection's key set. */
export const ltiKeySetParamSchema = z.object({ connectionId: validUuidSchema });

/** A JSON Web Key Set (RFC 7517, section 5) of a connection's public RS256 keys: one, and two during a rotation. */
export const ltiKeySetSchema = z.object({
  keys: z.array(
    z.object({
      kty: z.literal('RSA'),
      n: z.string().describe('RSA public key modulus.'),
      e: z.string().describe('RSA public key exponent.'),
      kid: z.string().describe('Key ID included in the header of client assertions signed with this key.'),
      alg: z.literal('RS256'),
      use: z.literal('sig'),
    }),
  ),
});

/** The LTI contexts of an organization, the most recently recorded first by default. */
export const listLtiContextsQuerySchema = pageQuerySchema.extend({
  connectionId: validUuidSchema.optional().describe('Filter contexts to a single LTI connection.'),
  channelId: validUuidSchema.optional().describe('Filter contexts to the ones mapped to a single channel.'),
  hasImportIssue: booleanTransformSchema.describe('Return only contexts whose last member import did not complete.'),
  orderBy: orderByQuerySchema(['createdAt'], 'createdAt desc'),
});

/** The columns of an LTI context that a response carries. */
export const ltiContextRowSchema = describeFields(
  createSelectSchema(ltiContextsTable).pick({
    id: true,
    connectionId: true,
    contextId: true,
    label: true,
    title: true,
    membershipsUrl: true,
    importRanAt: true,
    importFoundCount: true,
    importIssue: true,
    createdAt: true,
  }),
  {
    connectionId: 'LTI connection that last launched this context, or null if deleted.',
    contextId: 'Platform identifier for the LTI context.',
    label: 'Short context label from the platform, such as a course code.',
    membershipsUrl: 'Platform NRPS memberships URL from the last launch that provided one, or null.',
    importRanAt: 'Timestamp of the last member import, or null before the first run.',
    importFoundCount: 'Number of users found on the platform during the last member import.',
    importIssue:
      'Reason the last member import did not complete, or null if all members were synced. Covers re-registration required, rejected platform URL, rejected scope/token/member list, retryable or exhausted failure, page cap or member limit exceeded, or inactive connection, organization, or channel.',
    createdAt: 'Timestamp when the first launch recorded this context.',
  },
);

export const ltiContextSchema = ltiContextRowSchema.extend({ channel: channelBaseSchema });

/** An LTI connection as its organization's admins get it. */
export const ltiConnectionSchema = connectionSchema
  .extend({
    contextCount: z.number().int().describe('Number of LTI contexts last launched through this connection.'),
    issueCount: z.number().int().describe('Number of those contexts whose last member import did not complete.'),
    importIssue: z
      .enum(ltiConnectionIssues)
      .nullable()
      .describe('Reason the latest member import failed when it applies to every context of the connection, otherwise null.'),
  })
  .openapi('LtiConnection', {
    description: 'Registered LTI platform with the number of contexts it launched.',
    example: mockLtiConnectionResponse(),
    'x-tags': schemaTags('data', 'connections', 'cella'),
  });

/** The path of one LTI connection of an organization. */
export const ltiConnectionParamSchema = organizationParamSchema.extend({ ltiConnectionId: validIdSchema });

export const updateLtiConnectionBodySchema = z.object({
  status: z.enum(connectionStatuses).exclude(['pending']).describe('A disabled connection rejects launches and the sessions they started.'),
});
