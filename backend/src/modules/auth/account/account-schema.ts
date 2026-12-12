// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { mockMeAuthResponse } from '#/modules/auth/auth-mocks';
import { federationRefSchema } from '#/modules/auth/core/federations/federations-schema';
import { sessionBaseSchema } from '#/modules/auth/core/sessions/sessions-schema';
import { passkeySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { enabledOAuthProvidersSchema } from '#/modules/user/user-schema';
import { userIdParamSchema, validIdSchema } from '#/schemas';

const sessionSchema = sessionBaseSchema.extend({
  current: z.boolean(),
  newDevice: z.boolean().openapi({ description: 'The browser was first seen recently and is not the first one known.' }),
});

const methodDatesShape = { createdAt: z.string(), lastUsedAt: z.union([z.string(), z.null()]) };

/** An external identity the account holds; `email` is the address its provider asserted last. */
const identityShape = { id: z.string(), email: z.union([z.string(), z.null()]), ...methodDatesShape };

/** An active SSO connection of a tenant the user belongs to, or of an identity the user holds. */
const institutionAccountSchema = z.object({
  connectionId: z.string(),
  name: z.string(),
  federation: federationRefSchema,
  identity: z.union([z.object(identityShape), z.null()]).describe('The identity the account holds through this connection; null when not connected'),
});

export const meAuthSchema = z
  .object({
    oauthIdentities: z.array(z.object({ provider: enabledOAuthProvidersSchema, ...identityShape })),
    institutions: z.array(institutionAccountSchema),
    secondaryEmails: z
      .array(z.object({ id: z.string(), email: z.string(), provenAt: z.string() }))
      .describe('Proven addresses besides the primary; a sign-in link to any of them signs in to the account.'),
    totp: z
      .union([z.object(methodDatesShape), z.null()])
      .describe('Null without TOTP. Its last use is the start of the time step of the newest code it accepted.'),
    sessions: z.array(sessionSchema),
    passkeys: z.array(passkeySchema),
  })
  .openapi('MeAuth', {
    description:
      'How the signed-in user signs in: connected OAuth identities, the institutions of their organizations (connected or not), proven addresses besides the primary, passkeys, TOTP, and their live sessions, with when each method was added and last used. The account page lists it, where sessions can be ended and sign-in methods changed.',
    example: mockMeAuthResponse(),
    'x-tags': schemaTags('data', 'auth', 'cella'),
  });

export const toggleMfaBodySchema = z.object({ mfaRequired: z.boolean() });

export const identityIdParamSchema = z.object({ identityId: validIdSchema });
export const emailIdParamSchema = z.object({ emailId: validIdSchema });

/** What an administrator's sign-out of a user did. */
export const sessionsRevokedSchema = z.object({ revoked: z.number().describe('Sessions ended') });

/** The factor an administrator removes from another account: every passkey, or the authenticator app. */
export const recoverableFactorParamSchema = userIdParamSchema.extend({ factor: z.enum(['passkey', 'totp']) });

/** What an administrator's removal of a lost factor did. */
export const factorRemovedSchema = z.object({
  removed: z.number().describe('Passkeys removed, or 1 for the authenticator app'),
  mfaDisabled: z.boolean().describe('Whether MFA turned off because a required method is gone'),
});

/** What an administrator's removal of a user's connected accounts did. */
export const identitiesRemovedSchema = z.object({
  identities: z.number().describe('Provider and institution accounts disconnected'),
  emails: z.number().describe('Addresses besides the primary removed'),
});
