// review:unreviewed

import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'activities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  hidden: true,
  description: `Audit trail of CDC-captured row mutations (creates, updates, and deletes with actor attribution) and
    API security events such as sign-ins and rejected requests. Activities can also be extended for webhook delivery.`,
  securityEvents: [{ type: 'authz.denied', kind: 'access', details: ['operationId', 'type'] }],
});
