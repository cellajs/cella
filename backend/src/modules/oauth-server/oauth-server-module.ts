// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { oauthServerHandlers } from '#/modules/oauth-server/oauth-server-handlers';

defineBackendModule({
  name: 'oauth-server',
  maintainer: 'cella',
  packages: ['backend'],
  description: `OAuth 2.0 and OIDC authorization server mounted under /oauth, issuing access tokens for the API and MCP
    endpoints. It runs either as a standalone service (SERVICE=oauth) or in-process under singleVM, with expired
    records pruned by nightly retention.`,
  routes: [{ path: '/organizations/:organizationId', app: oauthServerHandlers }],
});
