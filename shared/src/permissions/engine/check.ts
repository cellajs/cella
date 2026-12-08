import type { ChannelEntityType, EntityActionType, EntityType } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import { allActionsAllowed, allActionsDenied, createActionRecord } from '../action-helpers.ts';
import { boundHostIdOf } from '../bound-rows.ts';
import { type ConditionActor, conditionRowOf, isRowCondition, matchesRowCondition, type RowConditionName } from '../row-conditions.ts';
import type { EntityActionPermissions, PolicyMatrix } from '../types.ts';
import { type HierarchyOverrides, resolveHierarchy } from './resolve-hierarchy.ts';
import type { Binding, PermissionCheckOptions, PermissionDecision, RowToCheck } from './types.ts';
import { validateBinding, validateRowToCheck } from './validation.ts';

/** One role's bindings on one channel type: the ids of the channels it is held in. */
interface RoleChannels {
  channelType: ChannelEntityType;
  role: string;
  channelIds: Set<string>;
}

/** A bindings array as the engine reads it. */
interface BindingIndex<T extends Binding> {
  /** Bindings keyed by `${channelType}:${channelId}`. */
  byChannel: Map<string, T[]>;
  /** Channel ids keyed by `${channelType}:${role}`. */
  byRole: Map<string, RoleChannels>;
}

/** Permissions keyed by `${channelType}:${role}`. */
export type PolicyIndex = Map<string, EntityActionPermissions>;

/**
 * Validated indexes cached by array identity. A membership update replaces the array: a stable reference is safe to
 * reuse, and the WeakMap releases entries with them. Never mutate a bindings array after passing it to a check.
 */
const bindingIndexMemo = new WeakMap<object, BindingIndex<Binding>>();

/**
 * Memoized by input identity.
 * @throws Error for a binding `validateBinding` refuses.
 */
const getBindingIndex = <T extends Binding>(bindings: readonly T[]): BindingIndex<T> => {
  const cached = bindingIndexMemo.get(bindings);
  if (cached) return cached as BindingIndex<T>;

  const index: BindingIndex<T> = { byChannel: new Map(), byRole: new Map() };
  bindings.forEach((binding, i) => {
    validateBinding(binding, i);
    const { channelType, channelId, role } = binding;
    const onChannel = index.byChannel.get(`${channelType}:${channelId}`) ?? [];
    onChannel.push(binding);
    index.byChannel.set(`${channelType}:${channelId}`, onChannel);
    const held = index.byRole.get(`${channelType}:${role}`) ?? { channelType, role, channelIds: new Set<string>() };
    held.channelIds.add(channelId);
    index.byRole.set(`${channelType}:${role}`, held);
  });
  bindingIndexMemo.set(bindings, index as BindingIndex<Binding>);
  return index;
};

/** Indexes one entity type's policies by channel type and role: the matrix's one reader, for the row check and a list's filter alike. */
export const buildPolicyIndex = (policies: PolicyMatrix, entityType: EntityType): PolicyIndex => {
  const index: PolicyIndex = new Map();
  const entityPolicies = policies[entityType] ?? [];
  for (const policy of entityPolicies) index.set(`${policy.channelType}:${policy.role}`, policy.permissions);
  return index;
};

/** A channel row's own id for its own type, else the id the row carries of a channel above. */
const channelIdAt = (row: RowToCheck, channelType: ChannelEntityType): string | null | undefined => {
  if (row.entityType === channelType && row.id) {
    return row.id;
  }
  return row.channelIds[channelType];
};

/**
 * Whether the row is a draft: false for one without `fields` (a create, or a place a question names) and for
 * a type that declares no drafts.
 * @throws Error when the type declares drafts and a row the server read lacks `publishedAt`: a narrowed select must not
 * read as published. A `served` row without it reads as published.
 */
const isDraftRow = (row: RowToCheck, hierarchy: EntityHierarchy): boolean => {
  if (!row.fields || !hierarchy.canDraft(row.entityType)) return false;
  const { publishedAt } = row.fields;
  if (publishedAt === undefined) {
    if (row.served) return false;
    throw new Error(`[Permission] A ${row.entityType} row without publishedAt: its type declares drafts, so every check selects it.`);
  }
  return publishedAt === null;
};

/** The product draft rule: a draft is its author's alone, system admins included, and missing to anyone else. */
export const hidesProductDraft = (row: RowToCheck, actorId: string | undefined, hierarchy: EntityHierarchy): boolean =>
  hierarchy.isProduct(row.entityType) && isDraftRow(row, hierarchy) && (!actorId || row.createdBy !== actorId);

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
 * The matrix's one reader of bindings: what they allow on an entity type, per action. A binding counts on the
 * channels of `channels` alone, through the cell of its role. A product or `user` row lies at a home channel, and a
 * role that `hierarchy.elevatedGrants` does not hold reaches only the rows homed at its own channel; a channel row
 * counts every binding above it. The single-row check and the SQL of a list both read these grants.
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
 * What `bindings` allow on `entityType`, per action, under `policies`: the grants a list turns into SQL. Neither the
 * system admin bypass nor a key's access scopes are in them.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const grantsOf = (
  policies: PolicyMatrix,
  bindings: readonly Binding[],
  entityType: EntityType,
  overrides?: HierarchyOverrides,
): GrantsByAction => {
  const { hierarchy, orderedChannels } = resolveHierarchy(overrides);
  const heldRoles = getBindingIndex(bindings).byRole.values();
  return grantsFrom(buildPolicyIndex(policies, entityType), heldRoles, entityType, orderedChannels(entityType), hierarchy);
};

/**
 * One row's decision from the grants on its type, on `channels` (most specific first). Named row conditions are
 * matched against the row's `fields`. A draft product decides as missing to all but its author; a draft channel
 * to all but a member of it and whoever may update it.
 */
const decide = <T extends Binding>(
  index: BindingIndex<T>,
  grants: GrantsByAction,
  row: RowToCheck,
  channels: readonly ChannelEntityType[],
  hierarchy: EntityHierarchy,
  options: PermissionCheckOptions,
): PermissionDecision<T> => {
  const { actorId, visitorViews, shareCode } = options;
  const primaryChannel = channels[0];
  if (primaryChannel === undefined) throw new Error(`[Permission] ${row.entityType} has no channel to check`);

  const primaryChannelId = channelIdAt(row, primaryChannel);
  const binding = (primaryChannelId && index.byChannel.get(`${primaryChannel}:${primaryChannelId}`)?.[0]) || null;

  // A bound row reads where its host row reads, which this row cannot tell: refused here, system admins included.
  if (boundHostIdOf(row, options.productBindings) !== null) return { can: { ...allActionsDenied }, membership: binding };
  if (hidesProductDraft(row, actorId, hierarchy)) return { can: { ...allActionsDenied }, membership: binding };
  if (options.isSystemAdmin === true) return { can: { ...allActionsAllowed }, membership: binding };

  const conditionRow = conditionRowOf(row);
  const conditionActor: ConditionActor = { actorId, shareCode };

  // A product row or a person lies at a home channel, the first it carries an id of; a channel is its own.
  const isHomed = row.entityType !== primaryChannel;
  const homeChannel = isHomed ? channels.find((channelType) => channelIdAt(row, channelType)) : undefined;
  const admits = ({ channelType, channelIds, condition, homeOnly }: Grant): boolean => {
    const channelId = channelIdAt(row, channelType);
    if (!channelId || !channelIds.has(channelId) || (homeOnly && channelType !== homeChannel)) return false;
    return !condition || matchesRowCondition(condition, conditionRow, conditionActor);
  };
  const can: Record<EntityActionType, boolean> = createActionRecord((action) => grants[action].some(admits));

  // A share widens only a visitor's read, of the one row whose code they present.
  if (visitorViews?.[row.entityType] && matchesRowCondition('shared', conditionRow, conditionActor)) can.read = true;

  // A channel's primary bindings are those on the channel itself.
  if (!isHomed && !binding && !can.update && isDraftRow(row, hierarchy)) return { can: { ...allActionsDenied }, membership: binding };
  return { can, membership: binding };
};

/** One actor's inputs to a decision: bindings plus the actor fields the engine reads. A visitor holds no bindings and no `actorId`. */
export interface EngineAccess<T extends Binding = Binding> {
  bindings: T[];
  actorId?: string;
  isSystemAdmin?: boolean;
  shareCode?: string;
}

/** One row returns a `PermissionDecision`; an array returns a `Map` keyed by row id, or `_idx:<position>` without one. */
export function getAllDecisions<T extends Binding>(
  policies: PolicyMatrix,
  bindings: T[],
  rows: RowToCheck,
  options?: PermissionCheckOptions,
): PermissionDecision<T>;
export function getAllDecisions<T extends Binding>(
  policies: PolicyMatrix,
  bindings: T[],
  rows: RowToCheck[],
  options?: PermissionCheckOptions,
): Map<string, PermissionDecision<T>>;
export function getAllDecisions<T extends Binding>(
  policies: PolicyMatrix,
  bindings: T[],
  rows: RowToCheck | RowToCheck[],
  options?: PermissionCheckOptions,
): PermissionDecision<T> | Map<string, PermissionDecision<T>> {
  const list = Array.isArray(rows) ? rows : [rows];
  const results = new Map<string, PermissionDecision<T>>();
  // An empty batch decides nothing and validates no binding.
  if (list.length === 0) return results;

  const { hierarchy, orderedChannels } = resolveHierarchy(options);
  list.forEach((row, i) => {
    validateRowToCheck(row, i, hierarchy);
  });

  const index = getBindingIndex(bindings);
  const engineOptions = options ?? {};

  // Resolved once per entity type of the call: its grants and the channels its bindings sit on.
  const perEntityType = new Map<EntityType, { grants: GrantsByAction; channels: ChannelEntityType[] }>();
  const decideOne = (row: RowToCheck): PermissionDecision<T> => {
    let resolved = perEntityType.get(row.entityType);
    if (!resolved) {
      const channels = orderedChannels(row.entityType);
      const policyIndex = buildPolicyIndex(policies, row.entityType);
      resolved = { grants: grantsFrom(policyIndex, index.byRole.values(), row.entityType, channels, hierarchy), channels };
      perEntityType.set(row.entityType, resolved);
    }
    return decide(index, resolved.grants, row, resolved.channels, hierarchy, engineOptions);
  };

  if (!Array.isArray(rows)) return decideOne(rows);

  rows.forEach((row, i) => {
    results.set(row.id ?? `_idx:${i}`, decideOne(row));
  });
  return results;
}

/**
 * Many actors against one row, each decided from its own bindings. An access whose bindings fail
 * `validateBinding` is denied every action and the rest still resolve: one corrupt stream subscriber never takes
 * the batch down with it.
 * @returns One action record per access, in their order.
 */
export const getDecisionsForAccesses = <T extends Binding>(
  policies: PolicyMatrix,
  accesses: EngineAccess<T>[],
  row: RowToCheck,
  options?: PermissionCheckOptions,
): Record<EntityActionType, boolean>[] => {
  const { hierarchy, orderedChannels } = resolveHierarchy(options);
  validateRowToCheck(row, undefined, hierarchy);

  const channels = orderedChannels(row.entityType);
  const policyIndex = buildPolicyIndex(policies, row.entityType);

  return accesses.map(({ bindings, actorId, isSystemAdmin, shareCode }) => {
    let index: BindingIndex<T>;
    try {
      index = getBindingIndex(bindings);
    } catch {
      return allActionsDenied;
    }
    const grants = grantsFrom(policyIndex, index.byRole.values(), row.entityType, channels, hierarchy);
    return decide(index, grants, row, channels, hierarchy, { ...options, actorId, isSystemAdmin, shareCode }).can;
  });
};
