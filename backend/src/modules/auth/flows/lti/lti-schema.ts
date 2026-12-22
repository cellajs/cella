// review:unreviewed

import { z } from '@hono/zod-openapi';
import { maxLength } from '#/db/utils/constraints';
import { isFetchableUrl } from '#/lib/guarded-fetch';
import { canvasMembers, ltiPlatformConfigurationMember } from '#/lib/lti-vocabulary';
import { ltiImportIssues } from '#/modules/auth/flows/lti/lti-contexts-db';
import { orderByQuerySchema, pageQuerySchema, validDomainSchema, validUuidSchema } from '#/schemas';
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
export const profileClaim = z.string().min(1).max(maxLength.field).optional().catch(undefined);

const platformUrlSchema = z.string().max(maxLength.url).refine(isFetchableUrl);
const memberListSchema = z.array(z.string().max(maxLength.field)).max(100);

/** A platform's OpenID configuration with the members the spec requires; unknown members are dropped. */
export const ltiPlatformConfigurationSchema = z.object({
  issuer: z.string().max(maxLength.field).refine(isFetchableUrl),
  authorization_endpoint: platformUrlSchema,
  registration_endpoint: platformUrlSchema,
  jwks_uri: platformUrlSchema,
  token_endpoint: platformUrlSchema,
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

/** An ID token: a few kilobytes, more with many custom parameters. */
const idTokenSchema = z
  .string()
  .max(32 * 1024)
  .optional();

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
  id_token: idTokenSchema.describe('Signed LTI launch ID token.'),
  state: z.string().max(maxLength.url).optional().describe('State parameter sent in the login initiation request.'),
  error: z
    .string()
    .max(maxLength.field)
    .optional()
    .describe('OAuth error code returned when the platform rejects the launch instead of sending an ID token.'),
  error_description: z.string().max(maxLength.url).optional(),
});

/** What the launch page posts to the finish route: the platform's launch, and the value the frame kept for it. */
export const ltiFinishFormSchema = z.object({
  id_token: idTokenSchema,
  state: z.string().max(maxLength.url).optional(),
  storage_value: z.string().max(maxLength.field).optional(),
});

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
  orderBy: orderByQuerySchema(['createdAt'], 'createdAt desc'),
});

export const ltiContextSchema = z.object({
  id: z.string(),
  connectionId: z.string().nullable().describe('LTI connection that last launched this context, or null if deleted.'),
  contextId: z.string().describe('Platform identifier for the LTI context.'),
  label: z.string().nullable().describe('Short context label from the platform, such as a course code.'),
  title: z.string().nullable(),
  channel: channelBaseSchema,
  membershipsUrl: z.string().nullable().describe('Platform NRPS memberships URL from the last launch that provided one, or null.'),
  importRanAt: z.string().nullable().describe('Timestamp of the last member import, or null before the first run.'),
  importFoundCount: z.int().nullable().describe('Number of users found on the platform during the last member import.'),
  importIssue: z
    .enum(ltiImportIssues)
    .nullable()
    .describe(
      'Reason the last member import did not complete, or null if all members were synced. Covers re-registration required, rejected platform URL, rejected scope/token/member list, retryable or exhausted failure, page cap or member limit exceeded, or inactive connection, organization, or channel.',
    ),
  createdAt: z.string().describe('Timestamp when the first launch recorded this context.'),
});
