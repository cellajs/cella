// review:unreviewed

import type { ChannelEntityType, EntityActionType, EntityType } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import { recordFromKeys } from '../../utils/object-keys.ts';
import { boundHostIdOf } from '../bound-rows.ts';
import { type ConditionActor, conditionRowOf, isRowCondition, matchesRowCondition, type RowConditionName } from '../row-conditions.ts';
import type { EntityActionPermissions, PolicyMatrix, VisitorViews } from '../types.ts';
import { type HierarchyOverrides, type ResolvedHierarchy, resolveHierarchy } from './resolve-hierarchy.ts';
import type { Binding, EngineAccess, PermissionCheckOptions, PermissionDecision, RowToCheck } from './types.ts';
import { validateBinding, validateRowToCheck } from './validation.ts';

/** The secure-by-default base for building a permission record. */
const allActionsDenied = Object.freeze(recordFromKeys(appConfig.entityActions, () => false as const));

/** One role's bindings on one channel type: the ids of the channels it is held in. */
interface RoleChannels {
  channelType: ChannelEntityType;
  role: string;
  channelIds: Set<string>;
}

interface BindingIndex<T extends Binding> {
  /** Bindings keyed by `${channelType}:${channelId}`. */
  byChannel: Map<string, T[]>;
  /** Channel ids keyed by `${channelType}:${role}`. */
  byRole: Map<string, RoleChannels>;
}

/** Permissions keyed by `${channelType}:${role}`. */
export type PolicyIndex = Map<string, EntityActionPermissions>;

/** Validated indexes cached by array identity: never mutate a bindings array after passing it to a check. */
const bindingIndexMemo = new WeakMap<object, BindingIndex<Binding>>();

/**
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

/** Indexes one entity type's policies by channel type and role: the policy matrix's one reader. */
export const buildPolicyIndex = (policies: PolicyMatrix, entityType: EntityType): PolicyIndex => {
  const index: PolicyIndex = new Map();
  const entityPolicies = policies[entityType] ?? [];
  for (const policy of entityPolicies) index.set(`${policy.channelType}:${policy.role}`, policy.permissions);
  return index;
};

const channelIdAt = (row: RowToCheck, channelType: ChannelEntityType): string | null | undefined => {
  if (row.entityType === channelType && row.id) {
    return row.id;
  }
  return row.channelIds[channelType];
};

/**
 * A narrowed select must not read as published.
 * @throws Error when a drafting type's row has `fields` but no `publishedAt`.
 */
const isDraftRow = (row: RowToCheck, hierarchy: EntityHierarchy): boolean => {
  if (!row.fields || !hierarchy.canDraft(row.entityType)) return false;
  const { publishedAt } = row.fields;
  if (publishedAt === undefined) {
    throw new Error(`[Permission] A ${row.entityType} row without publishedAt: its type declares drafts, so every check selects it.`);
  }
  return publishedAt === null;
};

/** The product draft rule: a draft is missing to everyone but its author. */
export const hidesProductDraft = (row: RowToCheck, actorId: string | undefined, hierarchy: EntityHierarchy): boolean =>
  hierarchy.isProduct(row.entityType) && isDraftRow(row, hierarchy) && (!actorId || row.createdBy !== actorId);

/**
 * What one role gives on an entity type's rows: those whose `channelType` id is in `channelIds`.
 * A `condition` keeps the rows it matches, and `notIn` drops rows that carry an id of a channel type it lists.
 */
export interface Grant {
  channelType: ChannelEntityType;
  channelIds: ReadonlySet<string>;
  condition?: RowConditionName;
  notIn: readonly ChannelEntityType[];
}

/** The grants for each action on one entity type, OR-combined: an action with no grant is denied. */
export type GrantsByAction = Record<EntityActionType, Grant[]>;

/**
 * A product or `user` row counts a role held above its home channel only if `hierarchy.elevatedRoles` holds that role.
 * A channel row counts every binding above it; the row check and a list's SQL both read these grants.
 */
const grantsFrom = (
  policyIndex: PolicyIndex,
  heldRoles: Iterable<RoleChannels>,
  entityType: EntityType,
  channels: readonly ChannelEntityType[],
  hierarchy: EntityHierarchy,
): GrantsByAction => {
  const grants = recordFromKeys(appConfig.entityActions, (): Grant[] => []);
  const isHomed = entityType !== channels[0];
  for (const { channelType, role, channelIds } of heldRoles) {
    // Missing policy rows deny by default, like omitted actions.
    const cells = channels.includes(channelType) ? policyIndex.get(`${channelType}:${role}`) : undefined;
    if (!cells) continue;
    // `channels` lists the most specific first: entries before `channelType` lie below it.
    const homeOnly = isHomed && !hierarchy.elevatedRoles.has(`${channelType}:${role}`);
    const notIn = homeOnly ? channels.slice(0, channels.indexOf(channelType)) : [];
    for (const action of appConfig.entityActions) {
      const cell = cells[action];
      if (cell !== 0) grants[action].push({ channelType, channelIds, ...(isRowCondition(cell) && { condition: cell }), notIn });
    }
  }
  return grants;
};

/**
 * Leaves out access scopes.
 * @throws Error for a binding `validateBinding` refuses.
 */
const grantsOf = (policies: PolicyMatrix, bindings: readonly Binding[], entityType: EntityType, overrides?: HierarchyOverrides): GrantsByAction => {
  const { hierarchy, orderedChannels } = resolveHierarchy(overrides);
  const heldRoles = getBindingIndex(bindings).byRole.values();
  return grantsFrom(buildPolicyIndex(policies, entityType), heldRoles, entityType, orderedChannels(entityType), hierarchy);
};

/** A draft channel shows only where an update grant or a role held on the channel itself reaches it. */
const draftChannelGrants = (update: readonly Grant[], heldRoles: Iterable<RoleChannels>, channelType: ChannelEntityType): Grant[] => [
  ...update,
  ...[...heldRoles].flatMap((held) => (held.channelType === channelType ? [{ channelType, channelIds: held.channelIds, notIn: [] }] : [])),
];

/**
 * A draft product is missing to all but its author.
 * A draft channel is missing to all but an actor whose `draftChannelGrants` reach it.
 */
const decide = <T extends Binding>(
  index: BindingIndex<T>,
  grants: GrantsByAction,
  row: RowToCheck,
  channels: readonly ChannelEntityType[],
  { actorId, linkCode }: EngineAccess<T>,
  { hierarchy, productBindings }: ResolvedHierarchy,
  visitorViews: VisitorViews | undefined,
): PermissionDecision<T> => {
  const primaryChannel = channels[0];
  if (primaryChannel === undefined) throw new Error(`[Permission] ${row.entityType} has no channel to check`);

  const primaryChannelId = channelIdAt(row, primaryChannel);
  const binding = (primaryChannelId && index.byChannel.get(`${primaryChannel}:${primaryChannelId}`)?.[0]) || null;

  // A bound row is readable where its host row is, which this row cannot tell: refused here.
  if (boundHostIdOf(row, productBindings) !== null) return { can: { ...allActionsDenied }, membership: binding };
  if (hidesProductDraft(row, actorId, hierarchy)) return { can: { ...allActionsDenied }, membership: binding };

  const conditionRow = conditionRowOf(row);
  const conditionActor: ConditionActor = { actorId, linkCode };

  const admits = ({ channelType, channelIds, condition, notIn }: Grant): boolean => {
    const channelId = channelIdAt(row, channelType);
    if (!channelId || !channelIds.has(channelId) || notIn.some((below) => channelIdAt(row, below))) return false;
    return !condition || matchesRowCondition(condition, conditionRow, conditionActor);
  };
  const can: Record<EntityActionType, boolean> = recordFromKeys(appConfig.entityActions, (action) => grants[action].some(admits));

  // A share widens only a visitor's read, of the one shared row whose link code they present.
  if (visitorViews?.[row.entityType] && matchesRowCondition('shared', conditionRow, conditionActor)) can.read = true;

  // The grants are asked first: a row they reach needs no `publishedAt`.
  const isChannel = row.entityType === primaryChannel;
  if (isChannel && !draftChannelGrants(grants.update, index.byRole.values(), primaryChannel).some(admits) && isDraftRow(row, hierarchy)) {
    return { can: { ...allActionsDenied }, membership: binding };
  }
  return { can, membership: binding };
};

/** A binding that names its organization. */
export interface OrganizationBinding extends Binding {
  organizationId: string;
}

/**
 * Grants for the product or `user` rows the row check admits in one organization, product drafts and bound rows aside.
 * Only that organization's bindings count.
 * A visitor holds no grant: a share opens one row, never a list.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const readGrantsOf = (
  policies: PolicyMatrix,
  { bindings }: EngineAccess<OrganizationBinding>,
  entityType: EntityType,
  organizationId: string,
  overrides?: HierarchyOverrides,
): Grant[] => {
  const inOrganization = ({ channelType, channelId, organizationId: id }: OrganizationBinding) =>
    (channelType === 'organization' ? channelId : id) === organizationId;
  return grantsOf(policies, bindings.filter(inOrganization), entityType, overrides).read;
};

/** What an actor reads of a channel type, as the grants a channel list turns into SQL. */
export interface ChannelReadGrants {
  read: Grant[];
  /** Set for a drafting type: a draft that `read` reaches shows only where one of these grants reaches it too. */
  drafts?: Grant[];
}

/**
 * What an actor reads of `channelType` in every organization: the rows the row check admits, draft rule included.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const channelReadGrantsOf = (
  policies: PolicyMatrix,
  { bindings }: EngineAccess,
  channelType: ChannelEntityType,
  overrides?: HierarchyOverrides,
): ChannelReadGrants => {
  const { read, update } = grantsOf(policies, bindings, channelType, overrides);
  if (!resolveHierarchy(overrides).hierarchy.canDraft(channelType)) return { read };
  return { read, drafts: draftChannelGrants(update, getBindingIndex(bindings).byRole.values(), channelType) };
};

/**
 * Whether the grants read every row at or below a channel: only that reader may see the type's total or newest activity time.
 * Such a total or activity time tells nothing the reader could not list.
 * @param idAt - The channel's id and the ids of the channels above it, by channel type.
 */
export const readsWholeChannel = (grants: readonly Grant[], idAt: Partial<Record<string, string | null>>): boolean =>
  grants.some(({ channelType, channelIds, condition, notIn }) => {
    const id = idAt[channelType];
    return !condition && notIn.length === 0 && !!id && channelIds.has(id);
  });

/** Decides validated rows for one access, building a type's grants at its first row. */
const deciderFor = <T extends Binding>(
  policies: PolicyMatrix,
  access: EngineAccess<T>,
  resolvedHierarchy: ResolvedHierarchy,
  visitorViews: VisitorViews | undefined,
) => {
  const { hierarchy, orderedChannels } = resolvedHierarchy;
  const index = getBindingIndex(access.bindings);

  const perEntityType = new Map<EntityType, { grants: GrantsByAction; channels: ChannelEntityType[] }>();
  return (row: RowToCheck): PermissionDecision<T> => {
    let resolved = perEntityType.get(row.entityType);
    if (!resolved) {
      const channels = orderedChannels(row.entityType);
      const policyIndex = buildPolicyIndex(policies, row.entityType);
      resolved = { grants: grantsFrom(policyIndex, index.byRole.values(), row.entityType, channels, hierarchy), channels };
      perEntityType.set(row.entityType, resolved);
    }
    return decide(index, resolved.grants, row, resolved.channels, access, resolvedHierarchy, visitorViews);
  };
};

/** One actor, one row. */
export const getDecision = <T extends Binding>(
  policies: PolicyMatrix,
  access: EngineAccess<T>,
  row: RowToCheck,
  options?: PermissionCheckOptions,
): PermissionDecision<T> => {
  const resolvedHierarchy = resolveHierarchy(options);
  validateRowToCheck(row, undefined, resolvedHierarchy.hierarchy);
  return deciderFor(policies, access, resolvedHierarchy, options?.visitorViews)(row);
};

/**
 * One actor, many rows, in one engine pass.
 * @returns One decision per row, in their order.
 */
export const getDecisionsPerRow = <T extends Binding>(
  policies: PolicyMatrix,
  access: EngineAccess<T>,
  rows: RowToCheck[],
  options?: PermissionCheckOptions,
): PermissionDecision<T>[] => {
  // An empty batch decides nothing and validates no binding.
  if (rows.length === 0) return [];

  const resolvedHierarchy = resolveHierarchy(options);
  rows.forEach((row, i) => {
    validateRowToCheck(row, i, resolvedHierarchy.hierarchy);
  });
  const decideOne = deciderFor(policies, access, resolvedHierarchy, options?.visitorViews);
  return rows.map((row) => decideOne(row));
};

/**
 * Many actors, one row; an access whose bindings fail `validateBinding` is denied everything without failing the rest.
 * @returns One action record per access, in their order.
 */
export const getDecisionsForAccesses = (
  policies: PolicyMatrix,
  accesses: EngineAccess[],
  row: RowToCheck,
  options?: PermissionCheckOptions,
): Record<EntityActionType, boolean>[] => {
  const resolvedHierarchy = resolveHierarchy(options);
  const { hierarchy, orderedChannels } = resolvedHierarchy;
  validateRowToCheck(row, undefined, hierarchy);

  const channels = orderedChannels(row.entityType);
  const policyIndex = buildPolicyIndex(policies, row.entityType);

  return accesses.map((access) => {
    let index: BindingIndex<Binding>;
    try {
      index = getBindingIndex(access.bindings);
    } catch {
      return allActionsDenied;
    }
    const grants = grantsFrom(policyIndex, index.byRole.values(), row.entityType, channels, hierarchy);
    return decide(index, grants, row, channels, access, resolvedHierarchy, options?.visitorViews).can;
  });
};
