// review status:unreviewed

import type { ConfigSwitch } from 'shared';
import { describe, expect, it } from 'vitest';
import { authMagicLinkRoutes } from '#/modules/auth/flows/magic/magic-routes';
import { authOAuthRoutes } from '#/modules/auth/flows/oauth/oauth-routes';
import { authPasskeysRoutes } from '#/modules/auth/flows/passkeys/passkeys-routes';
import { authTotpsRoutes } from '#/modules/auth/flows/totps/totps-routes';

/** A route here is refused before its guards while its sign-in method is off, except a factor deletion. */
const methodRoutes = { totp: authTotpsRoutes, passkey: authPasskeysRoutes, magic: authMagicLinkRoutes, oauth: authOAuthRoutes };
const reachableWhileOff = new Set(['deletePasskey', 'deleteTotp']);

const switchOf = (route: object) => (route as { 'x-enabled-by'?: ConfigSwitch })['x-enabled-by'];

describe('auth routes name their sign-in method as their switch', () => {
  for (const [method, routes] of Object.entries(methodRoutes)) {
    const switched = Object.entries(routes).filter(([name]) => !reachableWhileOff.has(name));
    it.each(switched)(`${method}: %s is switched by ${method}`, (_name, route) => {
      expect(switchOf(route)).toMatchObject({ authMethod: method });
    });
  }

  it('leaves factor deletion reachable while its method is off', () => {
    for (const name of reachableWhileOff) {
      const route = { ...authPasskeysRoutes, ...authTotpsRoutes }[name as 'deletePasskey' | 'deleteTotp'];
      expect(switchOf(route)).toBeUndefined();
    }
  });
});
