import type { ChannelEntityType, EntityActionType, EntityIdColumns, EntityRole, EntityType } from '../../../types.ts';
import type { ProductBinding } from '../../config-builder/types.ts';
import type { VisitorViews } from '../visitor-views.ts';
import type { HierarchyOverrides } from './resolve-hierarchy.ts';

export type ChannelIdColumns = EntityIdColumns<ChannelEntityType, string | null>;

/** Ancestor channel IDs by type. `null` marks an intentionally unused level. */
export type AncestorChannelIds = Partial<Record<ChannelEntityType, string | null>>;

/** Tier models may carry extra fields; these are the ones the engine reads. */
export interface AccessMembership {
  channelType: ChannelEntityType;
  channelId: string;
  role: EntityRole;
}

export type SubjectForPermission = {
  /** `user`: a person seen through one membership row, its ancestor ids those of the row's channel. @see build-subject.ts */
  entityType: EntityType;
  id?: string;
  /** Creator ID used by the built-in `own` condition. */
  createdBy?: string | null;
  channelIds: AncestorChannelIds;
  /**
   * Same-row fields read by row conditions. Row-local rules let the JavaScript check, the compiled SQL and stream
   * dispatch reach the same decision.
   * @see row-conditions.ts
   */
  row?: Record<string, unknown>;
  /**
   * Set by a client for a row the server answered with: a shape without `publishedAt` then reads as published, since
   * the server serves a draft only to whoever reads it. Absent on the server, where such a row throws.
   */
  served?: true;
};

export interface PermissionDecision<T extends AccessMembership = AccessMembership> {
  can: Record<EntityActionType, boolean>;
  /** The actor's first membership on the subject's primary channel, null without one. */
  membership: T | null;
}

export interface PermissionCheckOptions extends HierarchyOverrides {
  isSystemAdmin?: boolean;
  /** Acting actor id (a user or a service account). Required by `own` conditions. */
  actorId?: string;
  /** The types whose rows a visitor reads with their share code; the `checkAccess*` wrappers inject the configured ones. */
  visitorViews?: VisitorViews;
  /** The share code a visitor presents, read by the `shared` condition; never set beside `actorId`. */
  shareCode?: string;
  /** The bindings to read, the app's own when absent. A bound row is refused here and decided through its host (`checkAccess` with the host row). */
  productBindings?: readonly ProductBinding[];
}
