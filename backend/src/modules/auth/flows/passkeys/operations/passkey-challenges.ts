// review:unreviewed

import { getRandomValues } from 'node:crypto';
import {
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { appConfig } from 'shared';
import { passkeyAlgorithms } from 'shared/passkeys';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { deleteAuthCookie, getAuthCookie, setAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import type { PasskeyChallengePurpose } from '#/modules/auth/flows/passkeys/passkey-challenges-db';
import {
  deletePasskeyChallenge,
  findPasskeyByCredentialId,
  findPasskeyCredentialsByUser,
  insertPasskeyChallenge,
  updatePasskeyCounter,
} from '#/modules/auth/flows/passkeys/passkeys-queries';
import {
  type PasskeyTransport,
  passkeyTransportSchema,
  type WebAuthnAssertion,
  type WebAuthnAttestation,
} from '#/modules/auth/flows/passkeys/passkeys-schema';
import { hashToken } from '#/utils/hash-token';
import { isExpiredDate } from '#/utils/is-expired-date';
import { isoDateIn } from '#/utils/iso-date';
import { TimeSpan } from '#/utils/time-span';

// A passkey registered on one host never works on another: a staging passkey fails on production.
const relyingPartyId = new URL(appConfig.frontendUrl).hostname;
const expectedOrigin = appConfig.frontendUrl;

const dbCtx = { var: { db: baseDb } };

/** The upper end of WebAuthn's recommended ceremony timeouts (§13.4.3): an autofill ceremony may stay open a while. */
const challengeLifetime = new TimeSpan(10, 'm');

/** WebAuthn §7.1 step 25: a registration with a longer credential id fails. */
const maxCredentialIdBytes = 1023;

/** A response that does not verify is a failed sign-in: a 401 the sign-in limiter counts, never a server error. */
const verificationFailed = (error?: unknown) =>
  new AppError(401, 'passkey_verification_failed', 'warn', error instanceof Error ? { originalError: error } : {});

/** A registration response that does not verify is the request's fault: a 400, never a server error. */
const registrationFailed = (error?: unknown) =>
  new AppError(400, 'passkey_registration_failed', 'warn', error instanceof Error ? { originalError: error } : {});

interface IssuePasskeyChallengeOpts {
  purpose: PasskeyChallengePurpose;
  /** The account the challenge is for: its passkeys are offered for mfa or step-up, excluded for a registration. */
  userId?: string;
}

const isPasskeyTransport = (transport: string): transport is PasskeyTransport => passkeyTransportSchema.safeParse(transport).success;

/**
 * Hands this browser a new challenge for `purpose` and drops its previous one; the row stores only the hash.
 * @returns The challenge (32 random bytes, base64url) and `userId`'s passkeys with their reported transports.
 */
export const issuePasskeyChallenge = async (ctx: RequestContext, { purpose, userId }: IssuePasskeyChallengeOpts) => {
  const previous = getAuthCookie(ctx, 'passkey-challenge');
  if (previous) await deletePasskeyChallenge(dbCtx, { challengeHash: hashToken(previous) });

  const challenge = Buffer.from(getRandomValues(new Uint8Array(32))).toString('base64url');
  await insertPasskeyChallenge(dbCtx, {
    values: { challengeHash: hashToken(challenge), purpose, userId: userId ?? null, expiresAt: isoDateIn(challengeLifetime) },
  });
  setAuthCookie(ctx, 'passkey-challenge', challenge, challengeLifetime);

  const passkeys = userId ? await findPasskeyCredentialsByUser(dbCtx, { userId }) : [];
  const credentials = passkeys.map(({ credentialId, transports }) => {
    const known = transports?.filter(isPasskeyTransport) ?? [];
    return known.length ? { id: credentialId, transports: known } : { id: credentialId };
  });
  return { challenge, credentials };
};

/**
 * Deletes this browser's challenge before checking the response: each challenge is consumed once, pass or fail.
 * @throws AppError 401 `passkey_verification_failed` for a challenge that was never issued, is already used or expired,
 *   was issued for another purpose, or for another account than `userId`.
 */
const spendPasskeyChallenge = async (ctx: RequestContext, purpose: PasskeyChallengePurpose, userId?: string) => {
  const challenge = getAuthCookie(ctx, 'passkey-challenge');
  deleteAuthCookie(ctx, 'passkey-challenge');
  if (!challenge) throw verificationFailed();

  const issued = await deletePasskeyChallenge(dbCtx, { challengeHash: hashToken(challenge) });
  if (!issued || issued.purpose !== purpose || isExpiredDate(issued.expiresAt)) throw verificationFailed();
  if (issued.userId && issued.userId !== userId) throw verificationFailed();

  return challenge;
};

/**
 * Verifies a passkey registration response against the registration challenge this browser holds for `userId`.
 * @throws AppError 401 `passkey_verification_failed` without an active registration challenge, 400
 *   `passkey_registration_failed` for a response that does not verify.
 */
export const verifyPasskeyRegistration = async (ctx: RequestContext, attestation: WebAuthnAttestation, userId: string) => {
  const challenge = await spendPasskeyChallenge(ctx, 'registration', userId);

  const { verified, registrationInfo } = await verifyRegistrationResponse({
    // The request schema types `clientExtensionResults` as unknown, the library as extension outputs it never reads.
    response: attestation as RegistrationResponseJSON,
    expectedChallenge: challenge,
    expectedOrigin,
    expectedRPID: relyingPartyId,
    requireUserVerification: true,
    supportedAlgorithmIDs: [...passkeyAlgorithms],
  }).catch((error: unknown) => {
    throw registrationFailed(error);
  });

  if (!verified || !registrationInfo) throw registrationFailed();

  const { credential, aaguid, fmt, credentialDeviceType, credentialBackedUp } = registrationInfo;
  if (Buffer.from(credential.id, 'base64url').byteLength > maxCredentialIdBytes) throw registrationFailed();

  return {
    credentialId: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports?.length ? credential.transports : null,
    aaguid,
    attestationFormat: fmt,
    backupEligible: credentialDeviceType === 'multiDevice',
    backupState: credentialBackedUp,
  };
};

interface VerifyPasskeyAssertionOpts {
  assertion: WebAuthnAssertion;
  purpose: Exclude<PasskeyChallengePurpose, 'registration'>;
  /** The account the passkey must belong to; omitted for a sign-in, where the passkey identifies its account. */
  userId?: string;
}

/**
 * Verifies a passkey authentication response against the challenge of `purpose` this browser holds.
 * @returns The id of the account the passkey belongs to.
 * @throws AppError 401 `passkey_verification_failed`, or 404 `passkey_not_found` for a credential that is not
 *   registered (to the account `userId` specifies).
 */
export const verifyPasskeyAssertion = async (ctx: RequestContext, { assertion, purpose, userId }: VerifyPasskeyAssertionOpts): Promise<string> => {
  const challenge = await spendPasskeyChallenge(ctx, purpose, userId);

  const passkey = await findPasskeyByCredentialId(dbCtx, { credentialId: assertion.id, userId });
  if (!passkey) throw new AppError(404, 'passkey_not_found', 'warn');

  // The library throws for most mismatches and returns false for a bad signature.
  const { verified, authenticationInfo } = await verifyAuthenticationResponse({
    // The same gap as the registration's: `clientExtensionResults`.
    response: assertion as AuthenticationResponseJSON,
    expectedChallenge: challenge,
    expectedOrigin,
    expectedRPID: relyingPartyId,
    credential: { id: passkey.credentialId, publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')), counter: passkey.counter },
    requireUserVerification: true,
  }).catch((error: unknown) => {
    throw verificationFailed(error);
  });
  if (!verified) throw verificationFailed();

  const stored = await updatePasskeyCounter(dbCtx, {
    id: passkey.id,
    counter: authenticationInfo.newCounter,
    userHandle: assertion.response.userHandle,
  });
  if (!stored) throw verificationFailed();

  return passkey.userId;
};
