// review:reviewed by:flipvanhaaren (2026-12-27, a0366894)

import { appConfig } from '../src/config-builder/app-config.ts';
import { configurePermissions } from '../src/permissions/policy-matrix.ts';
import { unhandled } from '../src/utils/unhandled.ts';

// Access policies per entity type: `1` = allowed, `0`/omitted = denied (@see cella/docs/PERMISSIONS.md).

export const { policyMatrix, visitorViews, accessScopes } = configurePermissions(appConfig.entityTypes, ({ entityType, channels, visitorView }) => {
  switch (entityType) {
    case 'organization':
      // Org creation is gated by tenant quota, not this policy.
      channels.organization.admin({ read: 1, update: 1, delete: 1 });
      channels.organization.member({ read: 1, update: 0, delete: 0 });
      break;
    case 'attachment':
      visitorView();
      channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
      channels.organization.member({ create: 1, read: 1, update: 'own', delete: 'own' });
      break;
    case 'bundle':
      // Exports can include everything their creator can read, restricting access to the creator.
      channels.organization.admin({ create: 1, read: 'own', delete: 'own' });
      channels.organization.member({});
      break;
    case 'user':
      channels.organization.admin({ read: 1 });
      channels.organization.member({ read: 1 });
      break;
    default:
      unhandled(entityType);
  }
});
