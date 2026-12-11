// review status:unreviewed

import type { ChannelEntityType, EntityActionType, EntityIdColumns, EntityRole, EntityType } from '../../../types.ts';
import type { VisitorViews } from '../types.ts';
import type { HierarchyOverrides } from './resolve-hierarchy.ts';

export type ChannelIdColumns = EntityIdColumns<ChannelEntityType, string | null>;

/** Ancestor channel IDs by type. `null` marks an intentionally unused level. */
export type AncestorChannelIds = Partial<Record<ChannelEntityType, string | null>>;

/** A frontend or backend binding may carry extra fields; these are the ones the engine reads. */
export interface Binding {
  channelType: ChannelEntityType;
  channelId: string;
  role: EntityRole;
}

export type RowToCheck = {
  /** `user`: a person seen through one membership row, with `channelIds` of that row's channel. @see row-to-check.ts */
  entityType: EntityType;
  id?: string;
  /** Creator ID used by the built-in `own` condition. */
  createdBy?: string | null;
  channelIds: AncestorChannelIds;
  /** This row's fields that row conditions read: row-local rules let the JS check, SQL and stream dispatch agree. */
  fields?: Record<string, unknown>;
};

/** One actor's inputs to a decision; a visitor holds no bindings and no `actorId`. */
export interface EngineAccess<T extends Binding = Binding> {
  bindings: T[];
  /** A user or service account id, read by the `own` condition. */
  actorId?: string;
  /** The share code a visitor presents, read by the `shared` condition; never set beside `actorId`. */
  shareCode?: string;
}

export interface PermissionDecision<T extends Binding = Binding> {
  can: Record<EntityActionType, boolean>;
  /** The actor's first binding on the row's primary channel, a user's membership row; null without one. */
  membership: T | null;
}

export interface PermissionCheckOptions extends HierarchyOverrides {
  /** Types a visitor reads with a row's share code; the `checkAccess*` wrappers inject the configured ones. */
  visitorViews?: VisitorViews;
}
