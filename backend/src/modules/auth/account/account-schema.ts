// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/schema-tags';
import { mockMeAuthResponse } from '#/modules/auth/auth-mocks';
import { factorMethods } from '#/modules/auth/core/auth-methods';
import { federationRefSchema } from '#/modules/auth/core/federations/federations-schema';
import { sessionBaseSchema } from '#/modules/auth/core/sessions/sessions-schema';
import { passkeySchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { userIdParamSchema, validIdSchema } from '#/schemas';

const sessionSchema = sessionBaseSchema.extend({
  current: z.boolean(),
  newDevice: z.boolean().openapi({ description: 'Whether this browser was seen recently and is not the first known device.' }),
});

const methodDatesShape = { createdAt: z.string(), lastUsedAt: z.union([z.string(), z.null()]) };

/** An external identity the account holds; `email` is the address its federation asserted last. */
const identityShape = { id: z.string(), email: z.union([z.string(), z.null()]), ...methodDatesShape };

/** An active SSO connection of a tenant the user belongs to, or of an identity the user holds. */
const institutionAccountSchema = z.object({
  connectionId: z.string(),
  name: z.string(),
  federation: federationRefSchema,
  identities: z.array(z.object(identityShape)).describe('External identities linked to the account through this connection; empty if none.'),
});

export const meAuthSchema = z
  .object({
    institutions: z.array(institutionAccountSchema),
    secondaryEmails: z
      .array(z.object({ id: z.string(), email: z.string(), provenAt: z.string() }))
      .describe('Verified email addresses besides the primary; any of them can receive sign-in links for the account.'),
    totp: z
      .union([z.object(methodDatesShape), z.null()])
      .describe(
        'TOTP configuration dates, or null if TOTP is not enabled. `lastUsedAt` is the start of the time step for the most recently accepted code.',
      ),
    sessions: z.array(sessionSchema),
    passkeys: z.array(passkeySchema),
  })
  .openapi('MeAuth', {
    description:
      'Sign-in methods and active sessions for the signed-in user: organization SSO connections, verified secondary emails, passkeys, TOTP, and active sessions with creation and last-used timestamps.',
    example: mockMeAuthResponse(),
    'x-tags': schemaTags('data', 'auth', 'cella'),
  });

export const toggleMfaBodySchema = z.object({ mfaRequired: z.boolean() });

export const identityIdParamSchema = z.object({ identityId: validIdSchema });
export const emailIdParamSchema = z.object({ emailId: validIdSchema });

/** Result of an admin revoking a user's sessions. */
export const sessionsRevokedSchema = z.object({ revoked: z.number().describe('Number of sessions revoked.') });

/** Factor an admin deletes from another account: all passkeys or TOTP. */
export const recoverableFactorParamSchema = userIdParamSchema.extend({ factor: z.enum(factorMethods) });

/** Result of an admin deleting a user's lost factor. */
export const factorDeletedSchema = z.object({
  deleted: z.number().describe('Number of passkeys deleted, or 1 when deleting TOTP.'),
  mfaDisabled: z.boolean().describe('Whether MFA was disabled because no required second factor remains.'),
});

/** Result of an admin deleting a user's SSO identities and secondary emails. */
export const identitiesDeletedSchema = z.object({
  identities: z.number().describe('Number of institution identities deleted.'),
  emails: z.number().describe('Number of secondary email addresses deleted.'),
});
