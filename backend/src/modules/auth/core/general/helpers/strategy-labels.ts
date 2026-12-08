import { appConfig } from 'shared';
import type { AuthStrategy } from '#/modules/auth/core/strategies';

const builtInLabels = {
  passkey: 'Passkey',
  totp: 'Authenticator app',
  github: 'GitHub',
  google: 'Google',
  microsoft: 'Microsoft',
  magic: 'Magic link',
  email: 'Email',
  anonymous: 'Anonymous',
  lti: 'LTI launch',
};

const federationLabels = Object.fromEntries(Object.entries(appConfig.federations).map(([key, federation]) => [key, federation.name]));

/** Sign-in method labels keyed by strategy slug, which an identity stores as its provider. */
export const strategyLabels = { ...builtInLabels, ...federationLabels } as Record<AuthStrategy, string>;
