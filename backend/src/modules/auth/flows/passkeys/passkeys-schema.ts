// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/schema-tags';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { mockPasskeyChallengeResponse, mockPasskeyResponse } from '#/modules/auth/auth-mocks';
import { passkeyChallengePurposes } from '#/modules/auth/flows/passkeys/passkey-challenges-db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { maxLength } from '#/schemas';

/** Authenticator data and credential ids are a few hundred bytes; an attestation object carries a certificate chain. */
const webAuthnBlobLength = 16_384;
const base64urlString = z.string().max(maxLength.url);
/** A WebAuthn user handle: up to 64 bytes, as base64url without padding. */
const userHandleString = z
  .string()
  .max(86)
  .regex(/^[A-Za-z0-9_-]{1,86}$/);

/** A `step-up` challenge comes only from the step-up route, which needs a session. */
const passkeyChallengePurposeSchema = z.enum(passkeyChallengePurposes).exclude(['step-up']);

export const issuePasskeyChallengeBodySchema = z.object({ purpose: passkeyChallengePurposeSchema });

/**
 * `credentials` are the passkeys an MFA or step-up allows or a registration excludes; empty for a sign-in.
 * Browsers ignore a transport value they do not know (WebAuthn §5.8.4).
 */
export const passkeyChallengeSchema = z
  .object({
    challenge: z.string(),
    credentials: z.array(z.object({ id: z.string(), transports: z.array(z.string()).optional() })),
  })
  .openapi('PasskeyChallenge', {
    description: 'WebAuthn challenge for one passkey ceremony, with the passkeys it allows or excludes.',
    example: mockPasskeyChallengeResponse(),
    'x-tags': schemaTags('data', 'auth', 'cella'),
  });

/** WebAuthn registration response (`RegistrationResponseJSON`); binary fields are base64url strings. */
const webAuthnAttestationSchema = z.object({
  id: base64urlString,
  rawId: base64urlString,
  response: z.object({
    clientDataJSON: base64urlString,
    attestationObject: z.string().max(webAuthnBlobLength),
    authenticatorData: base64urlString.optional(),
    /** Open string set: the spec lets authenticators report transports the enum has not caught up with. */
    transports: z.array(z.string().max(maxLength.field)).max(10).optional(),
    publicKeyAlgorithm: z.number().optional(),
    publicKey: z.string().max(webAuthnBlobLength).optional(),
  }),
  authenticatorAttachment: z.enum(['cross-platform', 'platform']).optional(),
  type: z.literal('public-key'),
});
export type WebAuthnAttestation = z.infer<typeof webAuthnAttestationSchema>;

export const createPasskeyBodySchema = z.object({
  attestation: webAuthnAttestationSchema,
  nameOnDevice: z.string().max(maxLength.field),
  /** The user id the browser registered the credential under, kept for an export; an older client sends none. */
  userHandle: userHandleString.optional(),
});

/** A passkey as a response carries it: without its credential, its counter and the columns kept for a move to another authenticator. */
export const passkeySchema = createSelectSchema(passkeysTable)
  .pick({
    id: true,
    userId: true,
    deviceName: true,
    deviceType: true,
    deviceOs: true,
    browser: true,
    nameOnDevice: true,
    createdAt: true,
    lastUsedAt: true,
  })
  .openapi('Passkey', {
    description: 'Registered passkey of a user, with the device it was registered on.',
    example: mockPasskeyResponse(),
    'x-tags': schemaTags('data', 'auth', 'cella'),
  });

/** WebAuthn authentication response (`AuthenticationResponseJSON`); binary fields are base64url strings. */
export const webAuthnAssertionSchema = z.object({
  id: base64urlString,
  rawId: base64urlString,
  response: z.object({
    clientDataJSON: base64urlString,
    authenticatorData: base64urlString,
    signature: base64urlString,
    userHandle: userHandleString.optional(),
  }),
  authenticatorAttachment: z.enum(['cross-platform', 'platform']).optional(),
  type: z.literal('public-key'),
});
export type WebAuthnAssertion = z.infer<typeof webAuthnAssertionSchema>;

const passkeySignInPurposeSchema = passkeyChallengePurposeSchema.exclude(['registration']);

export const signInWithPasskeyBodySchema = z.object({ assertion: webAuthnAssertionSchema, purpose: passkeySignInPurposeSchema });
