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
 * in `channelIds`. A `condition` bounds them to the rows it matches, and `notIn` to the rows that carry no id of the
 * channel types it names: the ones below `channelType` for a role the hierarchy does not elevate, which reaches only
 * the rows homed at its own channel, and none for a role that reaches every row below it.
 */
export interface Grant {
  channelType: ChannelEntityType;
  channelIds: ReadonlySet<string>;
  condition?: RowConditionName;
  notIn: readonly ChannelEntityType[];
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
    // `channels` lists the most specific first: the ones before `channelType` lie below it.
    const homeOnly = isHomed && !hierarchy.elevatedGrants.has(`${channelType}:${role}`);
    const notIn = homeOnly ? channels.slice(0, channels.indexOf(channelType)) : [];
    for (const action of appConfig.entityActions) {
      const cell = cells[action];
      if (cell !== 0) grants[action].push({ channelType, channelIds, ...(isRowCondition(cell) && { condition: cell }), notIn });
    }
  }
  return grants;
};

/**
 * What `bindings` allow on `entityType`, per action, under `policies`. Neither the system admin bypass nor a key's
 * access scopes are in them.
 * @throws Error for a binding `validateBinding` refuses.
 */
const grantsOf = (policies: PolicyMatrix, bindings: readonly Binding[], entityType: EntityType, overrides?: HierarchyOverrides): GrantsByAction => {
  const { hierarchy, orderedChannels } = resolveHierarchy(overrides);
  const heldRoles = getBindingIndex(bindings).byRole.values();
  return grantsFrom(buildPolicyIndex(policies, entityType), heldRoles, entityType, orderedChannels(entityType), hierarchy);
};

/**
 * The grants that show a draft channel of `channelType`: an update grant, and a role held on the channel itself. A draft
 * is missing to everyone they do not reach. The row check and a channel list both read them.
 */
const draftChannelGrants = (update: readonly Grant[], heldRoles: Iterable<RoleChannels>, channelType: ChannelEntityType): Grant[] => [
  ...update,
  ...[...heldRoles].flatMap((held) => (held.channelType === channelType ? [{ channelType, channelIds: held.channelIds, notIn: [] }] : [])),
];

/**
 * One row's decision from the grants on its type, on `channels` (most specific first). Named row conditions are
 * matched against the row's `fields`. A draft product decides as missing to all but its author; a draft channel
 * to all but the holder of a role on it and whoever may update it (`draftChannelGrants`).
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

  const admits = ({ channelType, channelIds, condition, notIn }: Grant): boolean => {
    const channelId = channelIdAt(row, channelType);
    if (!channelId || !channelIds.has(channelId) || notIn.some((below) => channelIdAt(row, below))) return false;
    return !condition || matchesRowCondition(condition, conditionRow, conditionActor);
  };
  const can: Record<EntityActionType, boolean> = createActionRecord((action) => grants[action].some(admits));

  // A share widens only a visitor's read, of the one row whose code they present.
  if (visitorViews?.[row.entityType] && matchesRowCondition('shared', conditionRow, conditionActor)) can.read = true;

  // A channel is its own primary channel. The grants are asked first: a row they reach needs no `publishedAt`.
  const isChannel = row.entityType === primaryChannel;
  if (isChannel && !draftChannelGrants(grants.update, index.byRole.values(), primaryChannel).some(admits) && isDraftRow(row, hierarchy)) {
    return { can: { ...allActionsDenied }, membership: binding };
  }
  return { can, membership: binding };
};

/** One actor's inputs to a decision: bindings plus the actor fields the engine reads. A visitor holds no bindings and no `actorId`. */
export interface EngineAccess<T extends Binding = Binding> {
  bindings: T[];
  actorId?: string;
  isSystemAdmin?: boolean;
  shareCode?: string;
}

/** A binding that names its organization, as a membership row and a stored binding do. */
export type OrganizationBinding = Binding & { organizationId: string };

/**
 * What an actor reads of a product type or `user` inside one organization, as the grants a list turns into SQL: the rows
 * the row check admits there, product drafts and bound rows aside. Only the bindings of that organization count, and a
 * system admin holds one grant on the whole organization. A visitor holds no binding and so no grant: a share opens one
 * row, never a list.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const readGrantsOf = <T extends OrganizationBinding>(
  policies: PolicyMatrix,
  { bindings, isSystemAdmin }: EngineAccess<T>,
  entityType: EntityType,
  organizationId: string,
  overrides?: HierarchyOverrides,
): Grant[] => {
  if (isSystemAdmin) return [{ channelType: 'organization', channelIds: new Set([organizationId]), notIn: [] }];
  const inOrganization = ({ channelType, channelId, organizationId: id }: T) => (channelType === 'organization' ? channelId : id) === organizationId;
  return grantsOf(policies, bindings.filter(inOrganization), entityType, overrides).read;
};

/** What an actor reads of a channel type, as the grants a channel list turns into SQL. */
export interface ChannelReadGrants {
  /** A system admin reads every channel of the type. */
  everyRow: boolean;
  read: Grant[];
  /** Set for a type whose channels can be drafts: a draft among the rows `read` reaches shows only where one of these reaches it too. */
  drafts?: Grant[];
}

/**
 * What an actor reads of the channels of `channelType`, in every organization: the rows the row check admits, its
 * draft rule included.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const channelReadGrantsOf = (
  policies: PolicyMatrix,
  { bindings, isSystemAdmin }: EngineAccess,
  channelType: ChannelEntityType,
  overrides?: HierarchyOverrides,
): ChannelReadGrants => {
  if (isSystemAdmin) return { everyRow: true, read: [] };
  const { read, update } = grantsOf(policies, bindings, channelType, overrides);
  if (!resolveHierarchy(overrides).hierarchy.canDraft(channelType)) return { everyRow: false, read };
  return { everyRow: false, read, drafts: draftChannelGrants(update, getBindingIndex(bindings).byRole.values(), channelType) };
};

/**
 * Whether the grants read every row at or below a channel, whoever wrote it and wherever below it the row lies: a grant
 * on the channel or one above it, with no row condition and no `notIn`. Only such a reader may see a total or a newest
 * stamp of the type: it tells nothing they could not list.
 * @param idAt - The channel's id and the ids of the channels above it, by channel type.
 */
export const readsWholeChannel = (grants: readonly Grant[], idAt: Partial<Record<string, string | null>>): boolean =>
  grants.some(({ channelType, channelIds, condition, notIn }) => {
    const id = idAt[channelType];
    return !condition && notIn.length === 0 && !!id && channelIds.has(id);
  });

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
