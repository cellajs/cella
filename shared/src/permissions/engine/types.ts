// review:unreviewed

import type { ChannelEntityType, EntityActionType, EntityIdColumns, EntityRole, EntityType } from '../../../types.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import type { ProductBinding } from '../../config-builder/types.ts';
import type { AccessScope, AccessScopes } from '../access-scopes.ts';
import type { PolicyMatrix, VisitorViews } from '../types.ts';

export type ChannelIdColumns = EntityIdColumns<ChannelEntityType, string | null>;

/** Ancestor channel IDs by type. `null` marks an intentionally unused level. */
export type AncestorChannelIds = Partial<Record<ChannelEntityType, string | null>>;

/** A frontend or backend binding may carry extra fields; these are the ones the engine reads. */
export interface Binding {
  channelType: ChannelEntityType;
  channelId: string;
  role: EntityRole;
}

export interface RowToCheck {
  /** `user`: a person seen through one membership row, with `channelIds` of that row's channel. @see row-to-check.ts */
  entityType: EntityType;
  id?: string;
  /** Creator ID used by the built-in `own` condition. */
  createdBy?: string | null;
  channelIds: AncestorChannelIds;
  /** This row's fields that row conditions read: row-local rules let the JS check, SQL and stream dispatch agree. */
  fields?: Record<string, unknown>;
}

/**
 * `actorId` is a user or service account id; `scopes` is the API key's or access token's mask, null for a session.
 * `scopes` is required: a hand-built actor must state its mask and never fails open by omission.
 */
interface ActorFields {
  actorId: string;
  scopes: readonly AccessScope[] | null;
}

/** Bindings travel with their actor: no call site can pair one user's bindings with another user's actor. */
export type Access<T extends Binding = Binding> = (ActorFields & { bindings: T[] }) | { visitor: true; linkCode?: string };

/** What the engine decides from: the app's in `check-access.ts`, a fixture's in a test. */
export interface PermissionRules {
  /** The app's or a fixture's: `resolveHierarchy` narrows it. */
  hierarchy: EntityHierarchy;
  policyMatrix: PolicyMatrix;
  visitorViews: VisitorViews;
  productBindings: readonly ProductBinding[];
  accessScopes: AccessScopes;
}

export interface PermissionDecision<T extends Binding = Binding> {
  /** What the access scopes of an API key or access token leave of the actor's grants. */
  can: Record<EntityActionType, boolean>;
  /** The actor's first binding on the row's primary channel, a user's membership row; null without one. */
  membership: T | null;
}
