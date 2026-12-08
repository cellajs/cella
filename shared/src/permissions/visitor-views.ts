import type { EntityType } from '../../types.ts';

/**
 * The product types with a visitor view, keyed by type: a share link opens one of their rows to a visitor who presents
 * its share code, through the `shared` row condition, and to no one else. @see cella/docs/PERMISSIONS.md
 */
export type VisitorViews = Partial<Record<EntityType, true>>;
