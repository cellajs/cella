// review:unreviewed

import type { FederationKey } from 'shared';
import { federationKeys } from '#/modules/auth/core/federations/federation-keys';

/** The built-in sign-in methods; an anonymous account (a demo's) signs in only by `anonymous`. */
const baseAuthMethods = ['passkey', 'magic', 'anonymous', 'lti'] as const;

/** A sign-in method as a session records it. */
export type AuthMethod = (typeof baseAuthMethods)[number] | FederationKey;

/** Every `AuthMethod`, built when the backend loads: after the test setup adds its federation to the config. */
export const knownAuthMethods = [...baseAuthMethods, ...federationKeys] as const;

/** How a session last proved its user's presence again; `sso` is an SSO sign-in whose institution asserted MFA. */
export const stepUpProofs = ['passkey', 'totp', 'email', 'sso'] as const;
export type StepUpProof = (typeof stepUpProofs)[number];

/** The second factors an account can hold. */
export const factorMethods = ['passkey', 'totp'] as const satisfies readonly StepUpProof[];
export type FactorMethod = (typeof factorMethods)[number];

/** Whether a step-up proof counts as a second factor. */
export const isSecondFactor = (proof: StepUpProof | null | undefined): proof is 'passkey' | 'totp' | 'sso' =>
  proof === 'passkey' || proof === 'totp' || proof === 'sso';

/** The `amr` registry has no value for WebAuthn: a passkey takes the nearest pair. */
const amrValuesOf = (method: AuthMethod | StepUpProof): string[] => {
  if (method === 'passkey') return ['hwk', 'user'];
  if (method === 'totp' || method === 'email' || method === 'magic') return ['otp'];
  if (method === 'anonymous' || method === 'sso') return [];
  return [`ext:${method}`];
};

/** The RFC 8176 `amr` values of a sign-in and its step-up proof; a second-factor proof, a passkey sign-in's included, adds `mfa`. */
export const amrOf = (method: AuthMethod, factor: StepUpProof | null): string[] => {
  const values = new Set([...amrValuesOf(method), ...(factor ? amrValuesOf(factor) : [])]);
  if (isSecondFactor(factor)) values.add('mfa');
  return [...values];
};
