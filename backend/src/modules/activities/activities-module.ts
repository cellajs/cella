import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'activities',
  owner: 'cella',
  scope: ['frontend', 'backend'],
  hidden: true,
  description: `Audit log entries written by the CDC worker: each create, update and delete of a tracked row, with who
    wrote it, and the security events the API records, such as sign-ins and refused requests. Activities provide an
    audit trail and can be extended for webhook delivery.`,
  securityEvents: [{ type: 'authz.denied', category: 'access', details: ['operationId', 'type'] }],
});
