// review:unreviewed

import { appConfig, type FederationKey, recordFromKeys } from 'shared';
import type { AuthMethod } from '#/modules/auth/core/auth-methods';
import { federationKeys } from '#/modules/auth/core/federations/federation-keys';

const builtInLabels = {
  passkey: 'Passkey',
  totp: 'Authenticator app',
  magic: 'Magic link',
  email: 'Email',
  anonymous: 'Anonymous',
  lti: 'Platform launch',
} as const satisfies Record<Exclude<AuthMethod, FederationKey>, string>;

const federationLabels = recordFromKeys(federationKeys, (key) => appConfig.federations[key].name);

/** Sign-in method labels keyed by method slug, which an identity stores as its provider. */
export const authMethodLabels: Record<AuthMethod, string> = { ...builtInLabels, ...federationLabels };
