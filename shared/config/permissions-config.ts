// review:unreviewed

import { appConfig } from '../src/config-builder/app-config.ts';
import { configurePermissions } from '../src/permissions/policy-matrix.ts';
import { unhandled } from '../src/utils/unhandled.ts';

// Access policies per entity type: `1` = allowed, `0`/omitted = denied. Elevation vs. self rows,
// product home rows, visitorView and row conditions are all explained in cella/docs/PERMISSIONS.md.

export const { policyMatrix, visitorViews, accessScopes } = configurePermissions(appConfig.entityTypes, ({ entityType, channels, visitorView }) => {
  switch (entityType) {
    case 'organization':
      // self (this organization): create is inert here: org creation is gated by tenant quota, not this policy
      channels.organization.admin({ read: 1, update: 1, delete: 1 });
      channels.organization.member({ read: 1, update: 0, delete: 0 });
      break;
    case 'attachment':
      // A shared file's link opens it to whoever holds the link.
      visitorView();
      channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
      // 'own': members manage what they created; admins manage everything
      channels.organization.member({ create: 1, read: 1, update: 'own', delete: 'own' });
      break;
    case 'bundle':
      // An export is its creator's alone: it can hold everything they were able to read.
      channels.organization.admin({ create: 1, read: 'own', delete: 'own' });
      channels.organization.member({});
      break;
    case 'user':
      // Whom a role sees: the people whose membership rows lie where it reads. Both roles see the whole organization.
      channels.organization.admin({ read: 1 });
      channels.organization.member({ read: 1 });
      break;
    default:
      unhandled(entityType);
  }
});
