import type { EntityType } from '../../types.ts';

/** Product types where a share link opens one row, to a visitor who presents its share code and to no one else. */
export type VisitorViews = Partial<Record<EntityType, true>>;
