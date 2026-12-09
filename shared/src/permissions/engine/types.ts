import type { ChannelEntityType, EntityActionType, EntityIdColumns, EntityRole, EntityType } from '../../../types.ts';
import type { ProductBinding } from '../../config-builder/types.ts';
import type { VisitorViews } from '../visitor-views.ts';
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
  /** Client-only: a served row without `publishedAt` reads as published; drafts are served only to their readers. */
  served?: true;
};

export interface PermissionDecision<T extends Binding = Binding> {
  can: Record<EntityActionType, boolean>;
  /** The actor's first binding on the row's primary channel, a user's membership row; null without one. */
  membership: T | null;
}

export interface PermissionCheckOptions extends HierarchyOverrides {
  isSystemAdmin?: boolean;
  /** Acting actor id (a user or a service account). Required by `own` conditions. */
  actorId?: string;
  /** Types a visitor reads with a row's share code; the `checkAccess*` wrappers inject the configured ones. */
  visitorViews?: VisitorViews;
  /** The share code a visitor presents, read by the `shared` condition; never set beside `actorId`. */
  shareCode?: string;
  /** Product bindings, the app's own when absent; a bound row is refused here and decided through its host row. */
  productBindings?: readonly ProductBinding[];
}
