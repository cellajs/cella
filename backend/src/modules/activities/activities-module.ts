// review:unreviewed

import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'activities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  hidden: true,
  description: `Audit trail of CDC-captured row mutations (creates, updates, and deletes with actor attribution) and of
    sign-ins and rejected requests the API records without a row change. Activities can also be extended for webhook delivery.`,
  acts: [{ type: 'authz.denied', kind: 'access', details: ['operationId', 'type'] }],
});
