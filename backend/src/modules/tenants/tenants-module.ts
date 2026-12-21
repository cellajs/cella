// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { removeDueTenants } from '#/modules/tenants/operations/remove-due-tenants';
import { demoHandlers, tenantHandlers } from '#/modules/tenants/tenants-handlers';
import { tenantRemovedEmail } from '../../../emails';

defineBackendModule({
  name: 'tenants',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing tenants, the top-level Row-Level Security (RLS) isolation boundaries that hold
    quotas, rate limits, and authentication settings for an organization. Supports live, test, and temporary demo
    tenants, with scheduled cleanup removing expired demos and soft-deleted tenants after their retention period.`,
  // Hourly: a demo is removed within an hour of its expiry, and deleted tenants in the same pass.
  jobs: [{ name: 'tenants-removal', cron: '30 * * * *', run: () => removeDueTenants() }],
  routes: [
    { path: '/tenants', app: tenantHandlers },
    { path: '/demos', app: demoHandlers },
  ],
  emails: [tenantRemovedEmail],
});
