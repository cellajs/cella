// review status:unreviewed

import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'activities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  hidden: true,
  description: `Audit entries written by CDC: each create, update and delete of a tracked row, with who
    wrote it, and the security events the API records, such as sign-ins and refused requests. Activities provide an
    audit trail and can be extended for webhook delivery.`,
  securityEvents: [{ type: 'authz.denied', kind: 'access', details: ['operationId', 'type'] }],
});
