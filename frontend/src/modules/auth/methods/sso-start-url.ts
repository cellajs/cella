// review:unreviewed

import type { StartSsoData } from 'sdk';
import { appConfig } from 'shared';

/** Where the browser goes to sign in through an institution's connection, or through a federation at large. */
export function ssoStartUrl(target: { connectionId: string } | { federation: string }, { kind = 'auth', redirectPath }: StartSsoData['query'] = {}) {
  const base =
    'connectionId' in target
      ? `${appConfig.apiAuthUrl}/sso/connections/${target.connectionId}/start`
      : `${appConfig.apiAuthUrl}/sso/federations/${target.federation}/start`;
  const params = new URLSearchParams({ kind });
  if (redirectPath) params.set('redirectPath', redirectPath);
  return `${base}?${params}`;
}
