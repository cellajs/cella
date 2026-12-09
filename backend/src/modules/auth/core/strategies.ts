import type { FederationKey } from 'shared';
import { oauthProviders } from 'shared/config-builder/types';
import { federationKeys } from '#/modules/auth/core/federations/federation-keys';

/** The built-in sign-in methods; an account without an identity (a demo's) signs in only by `anonymous`. */
const baseAuthStrategies = [...oauthProviders, 'passkey', 'totp', 'email', 'magic', 'anonymous', 'lti'] as const;

/** A sign-in method as a session records it. */
export type AuthStrategy = (typeof baseAuthStrategies)[number] | FederationKey;

/** Every `AuthStrategy`, built when the backend loads: after the test setup adds its federation to the config. */
export const authStrategiesEnum = [...baseAuthStrategies, ...federationKeys] as const;

/** How a session last proved its user's presence again; `sso` is an SSO sign-in whose institution asserted MFA. */
export const stepUpProofs = ['passkey', 'totp', 'email', 'sso'] as const;
export type StepUpProof = (typeof stepUpProofs)[number];

/** Whether a step-up proof counts as a second factor. */
export const isSecondFactor = (proof: StepUpProof | null | undefined): proof is 'passkey' | 'totp' | 'sso' =>
  proof === 'passkey' || proof === 'totp' || proof === 'sso';

/** The `amr` registry has no value for WebAuthn: a passkey takes the nearest pair. */
const amrValuesOf = (method: AuthStrategy | StepUpProof): string[] => {
  if (method === 'passkey') return ['hwk', 'user'];
  if (method === 'totp' || method === 'email' || method === 'magic') return ['otp'];
  if (method === 'anonymous' || method === 'sso') return [];
  return [`ext:${method}`];
};

/** The RFC 8176 `amr` values of a sign-in; a passkey sign-in proves both factors and takes `mfa` by itself. */
export const amrOf = (strategy: AuthStrategy, factor: StepUpProof | null): string[] => {
  const values = new Set([...amrValuesOf(strategy), ...(factor ? amrValuesOf(factor) : [])]);
  if (strategy === 'passkey' || isSecondFactor(factor)) values.add('mfa');
  return [...values];
};
