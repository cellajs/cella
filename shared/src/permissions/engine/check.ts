import type { ChannelEntityType, EntityActionType, EntityType } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import { allActionsAllowed, allActionsDenied, createActionRecord } from '../action-helpers.ts';
import { boundHostIdOf } from '../bound-rows.ts';
import { type ConditionActor, conditionRowOf, isRowCondition, matchesRowCondition, type RowConditionName } from '../row-conditions.ts';
import type { EntityActionPermissions, PolicyMatrix } from '../types.ts';
import { type HierarchyOverrides, resolveHierarchy } from './resolve-hierarchy.ts';
import type { AccessMembership, PermissionCheckOptions, PermissionDecision, SubjectForPermission } from './types.ts';
import { validateMembership, validateSubject } from './validation.ts';

/** One role's memberships on one channel type: the ids of the channels it is held in. */
interface RoleChannels {
  channelType: ChannelEntityType;
  role: string;
  channelIds: Set<string>;
}

/** A memberships array as the engine reads it. */
interface MembershipIndex<T extends AccessMembership> {
  /** Memberships keyed by `${channelType}:${channelId}`. */
  byChannel: Map<string, T[]>;
  /** Channel ids keyed by `${channelType}:${role}`. */
  byRole: Map<string, RoleChannels>;
}

/** Permissions keyed by `${channelType}:${role}`. */
export type PolicyIndex = Map<string, EntityActionPermissions>;

/**
 * Validated indexes cached by array identity: membership updates replace arrays, so a stable
 * reference is safe to reuse and the WeakMap releases entries with them. Never mutate a
 * memberships array after passing it to a permission check.
 */
const membershipIndexMemo = new WeakMap<object, MembershipIndex<AccessMembership>>();

/**
 * Memoized by input identity.
 * @throws Error for a membership `validateMembership` refuses.
 */
const getMembershipIndex = <T extends AccessMembership>(memberships: readonly T[]): MembershipIndex<T> => {
  const cached = membershipIndexMemo.get(memberships);
  if (cached) return cached as MembershipIndex<T>;

  const index: MembershipIndex<T> = { byChannel: new Map(), byRole: new Map() };
  memberships.forEach((membership, i) => {
    validateMembership(membership, i);
    const { channelType, channelId, role } = membership;
    const onChannel = index.byChannel.get(`${channelType}:${channelId}`) ?? [];
    onChannel.push(membership);
    index.byChannel.set(`${channelType}:${channelId}`, onChannel);
    const held = index.byRole.get(`${channelType}:${role}`) ?? { channelType, role, channelIds: new Set<string>() };
    held.channelIds.add(channelId);
    index.byRole.set(`${channelType}:${role}`, held);
  });
  membershipIndexMemo.set(memberships, index as MembershipIndex<AccessMembership>);
  return index;
};

/** Indexes one entity type's policies by channel type and role: the matrix's one reader, for the row check and a list's filter alike. */
export const buildPolicyIndex = (policies: PolicyMatrix, entityType: EntityType): PolicyIndex => {
  const index: PolicyIndex = new Map();
  const entityPolicies = policies[entityType] ?? [];
  for (const policy of entityPolicies) index.set(`${policy.channelType}:${policy.role}`, policy.permissions);
  return index;
};

/** Resolves a channel subject's own ID before consulting its ancestor IDs. */
const getSubjectChannelId = (subject: SubjectForPermission, channelType: ChannelEntityType): string | null | undefined => {
  if (subject.entityType === channelType && subject.id) {
    return subject.id;
  }
  return subject.channelIds[channelType];
};

/**
 * Whether the subject is a draft row: false for a subject without a row (a create, or a place a question names) and for
 * a type that declares no drafts.
 * @throws Error when the type declares drafts and a row the server read lacks `publishedAt`: a narrowed select must not
 * read as published. A `served` subject without it reads as published.
 */
const isDraftRow = (subject: SubjectForPermission, hierarchy: EntityHierarchy): boolean => {
  if (!subject.row || !hierarchy.canDraft(subject.entityType)) return false;
  const { publishedAt } = subject.row;
  if (publishedAt === undefined) {
    if (subject.served) return false;
    throw new Error(`[Permission] A ${subject.entityType} row without publishedAt: its type declares drafts, so every check selects it.`);
  }
  return publishedAt === null;
};

/** The product draft rule: a draft is its author's alone, system admins included, and missing to anyone else. */
export const hidesProductDraft = (subject: SubjectForPermission, actorId: string | undefined, hierarchy: EntityHierarchy): boolean =>
  hierarchy.isProduct(subject.entityType) && isDraftRow(subject, hierarchy) && (!actorId || subject.createdBy !== actorId);

/**
 * What one role gives on the rows of an entity type, in the channels it is held in: the rows whose `channelType` id is
 * in `channelIds`. A `condition` bounds them to the rows it matches. `homeOnly`, set for a role the hierarchy does not
 * elevate, bounds them to the rows homed at `channelType`: those that carry no id of a channel below it.
 */
export interface Grant {
  channelType: ChannelEntityType;
  channelIds: ReadonlySet<string>;
  condition?: RowConditionName;
  homeOnly: boolean;
}

/** The grants for each action on one entity type, OR-combined: an action without one is denied. */
export type GrantsByAction = Record<EntityActionType, Grant[]>;

/**
 * The matrix's one reader of memberships: what they allow on an entity type, per action. A membership counts on the
 * channels of `channels` alone, through the cell of its role. A product or `user` row lies at a home channel, and a
 * role that `hierarchy.elevatedGrants` does not hold reaches only the rows homed at its own channel; a channel row
 * counts every membership above it. The single-row check and the SQL of a list both read these grants.
 */
const grantsFrom = (
  policyIndex: PolicyIndex,
  heldRoles: Iterable<RoleChannels>,
  entityType: EntityType,
  channels: readonly ChannelEntityType[],
  hierarchy: EntityHierarchy,
): GrantsByAction => {
  const grants = createActionRecord((): Grant[] => []);
  const isHomed = entityType !== channels[0];
  for (const { channelType, role, channelIds } of heldRoles) {
    // Missing policy rows deny by default, like omitted actions.
    const cells = channels.includes(channelType) ? policyIndex.get(`${channelType}:${role}`) : undefined;
    if (!cells) continue;
    // Nothing lies below the first channel, so a role there reaches every row it names.
    const homeOnly = isHomed && channelType !== channels[0] && !hierarchy.elevatedGrants.has(`${channelType}:${role}`);
    for (const action of appConfig.entityActions) {
      const cell = cells[action];
      if (cell !== 0) grants[action].push({ channelType, channelIds, ...(isRowCondition(cell) && { condition: cell }), homeOnly });
    }
  }
  return grants;
};

/**
 * What `memberships` allow on `entityType`, per action, under `policies`: the grants a list turns into SQL. Neither the
 * system admin bypass nor a key's access scopes are in them.
 * @throws Error for a membership `validateMembership` refuses.
 */
export const grantsOf = (
  policies: PolicyMatrix,
  memberships: readonly AccessMembership[],
  entityType: EntityType,
  overrides?: HierarchyOverrides,
): GrantsByAction => {
  const { hierarchy, orderedChannels } = resolveHierarchy(overrides);
  const heldRoles = getMembershipIndex(memberships).byRole.values();
  return grantsFrom(buildPolicyIndex(policies, entityType), heldRoles, entityType, orderedChannels(entityType), hierarchy);
};

/**
 * One subject's decision from the grants on its type, on `channels` (most specific first). Named row conditions are
 * matched against the subject's row fields. A draft product decides as missing to all but its author; a draft channel
 * to all but a member of it and whoever may update it.
 */
const decide = <T extends AccessMembership>(
  index: MembershipIndex<T>,
  grants: GrantsByAction,
  subject: SubjectForPermission,
  channels: readonly ChannelEntityType[],
  hierarchy: EntityHierarchy,
  options: PermissionCheckOptions,
): PermissionDecision<T> => {
  const { actorId, visitorViews, shareCode } = options;
  const primaryChannel = channels[0];
  if (primaryChannel === undefined) throw new Error(`[Permission] ${subject.entityType} has no channel to check`);

  const primaryChannelId = getSubjectChannelId(subject, primaryChannel);
  const membership = (primaryChannelId && index.byChannel.get(`${primaryChannel}:${primaryChannelId}`)?.[0]) || null;

  // A bound row reads where its host row reads, which this subject cannot tell: refused here, system admins included.
  if (boundHostIdOf(subject, options.productBindings) !== null) return { can: { ...allActionsDenied }, membership };
  if (hidesProductDraft(subject, actorId, hierarchy)) return { can: { ...allActionsDenied }, membership };
  if (options.isSystemAdmin === true) return { can: { ...allActionsAllowed }, membership };

  const conditionRow = conditionRowOf(subject);
  const conditionActor: ConditionActor = { actorId, shareCode };

  // A product or `user` subject lies at a home channel, the first it carries an id of; a channel subject is its own.
  const isHomedSubject = subject.entityType !== primaryChannel;
  const homeChannel = isHomedSubject ? channels.find((channelType) => getSubjectChannelId(subject, channelType)) : undefined;
  const admits = ({ channelType, channelIds, condition, homeOnly }: Grant): boolean => {
    const channelId = getSubjectChannelId(subject, channelType);
    if (!channelId || !channelIds.has(channelId) || (homeOnly && channelType !== homeChannel)) return false;
    return !condition || matchesRowCondition(condition, conditionRow, conditionActor);
  };
  const can: Record<EntityActionType, boolean> = createActionRecord((action) => grants[action].some(admits));

  // A share widens only a visitor's read, of the one row whose code they present.
  if (visitorViews?.[subject.entityType] && matchesRowCondition('shared', conditionRow, conditionActor)) can.read = true;

  // A channel subject's primary memberships are those of the channel itself.
  if (!isHomedSubject && !membership && !can.update && isDraftRow(subject, hierarchy)) return { can: { ...allActionsDenied }, membership };
  return { can, membership };
};

/** One actor's inputs to a decision: memberships plus the actor fields the engine reads. A visitor holds no memberships and no `actorId`. */
export interface EngineAccess<T extends AccessMembership = AccessMembership> {
  memberships: T[];
  actorId?: string;
  isSystemAdmin?: boolean;
  shareCode?: string;
}

/** One subject returns a `PermissionDecision`; an array returns a `Map` keyed by subject id, or `_idx:<position>` without one. */
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission,
  options?: PermissionCheckOptions,
): PermissionDecision<T>;
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission[],
  options?: PermissionCheckOptions,
): Map<string, PermissionDecision<T>>;
export function getAllDecisions<T extends AccessMembership>(
  policies: PolicyMatrix,
  memberships: T[],
  subjects: SubjectForPermission | SubjectForPermission[],
  options?: PermissionCheckOptions,
): PermissionDecision<T> | Map<string, PermissionDecision<T>> {
  const subjectArray = Array.isArray(subjects) ? subjects : [subjects];
  const results = new Map<string, PermissionDecision<T>>();
  // An empty batch decides nothing, so it validates no membership either.
  if (subjectArray.length === 0) return results;

  const { hierarchy, orderedChannels } = resolveHierarchy(options);
  subjectArray.forEach((subject, i) => {
    validateSubject(subject, i, hierarchy);
  });

  const index = getMembershipIndex(memberships);
  const engineOptions = options ?? {};

  // Resolved once per entity type of the call: its grants and the channels its memberships sit on.
  const perEntityType = new Map<EntityType, { grants: GrantsByAction; channels: ChannelEntityType[] }>();
  const decideOne = (subject: SubjectForPermission): PermissionDecision<T> => {
    let resolved = perEntityType.get(subject.entityType);
    if (!resolved) {
      const channels = orderedChannels(subject.entityType);
      const policyIndex = buildPolicyIndex(policies, subject.entityType);
      resolved = { grants: grantsFrom(policyIndex, index.byRole.values(), subject.entityType, channels, hierarchy), channels };
      perEntityType.set(subject.entityType, resolved);
    }
    return decide(index, resolved.grants, subject, resolved.channels, hierarchy, engineOptions);
  };

  if (!Array.isArray(subjects)) return decideOne(subjects);

  subjects.forEach((subject, i) => {
    results.set(subject.id ?? `_idx:${i}`, decideOne(subject));
  });
  return results;
}

/**
 * Many actors against one subject, each decided from its own memberships. An access whose memberships fail
 * `validateMembership` is denied every action and the rest still resolve: one corrupt stream subscriber never takes
 * the batch down with it.
 * @returns One action record per access, in their order.
 */
export const getDecisionsForAccesses = <T extends AccessMembership>(
  policies: PolicyMatrix,
  accesses: EngineAccess<T>[],
  subject: SubjectForPermission,
  options?: PermissionCheckOptions,
): Record<EntityActionType, boolean>[] => {
  const { hierarchy, orderedChannels } = resolveHierarchy(options);
  validateSubject(subject, undefined, hierarchy);

  const channels = orderedChannels(subject.entityType);
  const policyIndex = buildPolicyIndex(policies, subject.entityType);

  return accesses.map(({ memberships, actorId, isSystemAdmin, shareCode }) => {
    let index: MembershipIndex<T>;
    try {
      index = getMembershipIndex(memberships);
    } catch {
      return allActionsDenied;
    }
    const grants = grantsFrom(policyIndex, index.byRole.values(), subject.entityType, channels, hierarchy);
    return decide(index, grants, subject, channels, hierarchy, { ...options, actorId, isSystemAdmin, shareCode }).can;
  });
};
