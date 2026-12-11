// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { oauthServerHandlers } from '#/modules/oauth-server/oauth-server-handlers';

defineBackendModule({
  name: 'oauth-server',
  maintainer: 'cella',
  packages: ['backend'],
  description: `The authorization server: node-oidc-provider on the app origin under /oauth, issuing the access
    tokens the API and the MCP endpoint accept. Runs as its own process (SERVICE=oauth) or folded into the API under
    singleVM; the nightly retention job sweeps the store it writes.`,
  routes: [{ path: '/tenants/:tenantId', app: oauthServerHandlers }],
});
