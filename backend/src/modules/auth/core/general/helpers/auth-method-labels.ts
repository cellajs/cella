// review status:unreviewed

import { appConfig } from 'shared';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';

const builtInLabels = {
  passkey: 'Passkey',
  totp: 'Authenticator app',
  github: 'GitHub',
  google: 'Google',
  microsoft: 'Microsoft',
  magic: 'Magic link',
  email: 'Email',
  anonymous: 'Anonymous',
  lti: 'Platform launch',
};

const federationLabels = Object.fromEntries(Object.entries(appConfig.federations).map(([key, federation]) => [key, federation.name]));

/** Sign-in method labels keyed by method slug, which an identity stores as its provider. */
export const authMethodLabels = { ...builtInLabels, ...federationLabels } as Record<AuthMethod, string>;
