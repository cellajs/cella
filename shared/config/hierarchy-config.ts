// review:reviewed by:flipvanhaaren (2026-12-27, 369c87b9)

import { createEntityHierarchy, createRoleRegistry } from '../src/config-builder/entity-hierarchy.ts';

/** Single source of truth for all entity roles used in memberships and permissions. */
export const roles = createRoleRegistry(['admin', 'member'] as const);

/** Single-parent entity hierarchy declared before config.default.ts for type inference (@see cella/docs/PERMISSIONS.md). */
export const hierarchy = createEntityHierarchy(roles)
  .user()
  // Elevated roles reach product rows across the whole org; add `participant` last once a child channel exists.
  .organization({ roles: ['admin', 'member'], elevated: ['admin'], drafts: { prepareRoles: ['admin'] } })
  .product('attachment', { parent: 'organization', drafts: true })
  .product('bundle', { parent: 'organization' })
  .build();
