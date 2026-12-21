// review:unreviewed

import type { ChannelEntityType, EntityActionType, EntityType } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import { recordFromKeys } from '../../utils/object-keys.ts';
import { boundHostIdOf, productBindingOf, unboundRow } from '../bound-rows.ts';
import { type ConditionActor, conditionRowOf, isRowCondition, matchesRowCondition, type RowConditionName } from '../row-conditions.ts';
import type { EntityActionPermissions, PolicyMatrix } from '../types.ts';
import { type ResolvedHierarchy, resolveHierarchy } from './resolve-hierarchy.ts';
import type { Access, Binding, PermissionDecision, PermissionRules, RowToCheck } from './types.ts';
import { validateBinding, validateRowToCheck } from './validation.ts';

/** The secure-by-default base for building a permission record. */
const allActionsDenied = Object.freeze(recordFromKeys(appConfig.entityActions, () => false as const));

/** A visitor's bindings, as one array: the binding index is cached by array identity. */
const noBindings: never[] = [];

const bindingsOf = <T extends Binding>(access: Access<T>): T[] => ('visitor' in access ? noBindings : access.bindings);

/** The actor a row condition reads: a user or service account id, or the link code a visitor presents. */
const conditionActorOf = (access: Access): ConditionActor => ('visitor' in access ? { linkCode: access.linkCode } : { actorId: access.actorId });

/** `scopes` of an API key or access token narrow what its actor's grants allow, never widen it; null (a session) passes. */
export const scopesAllow = ({ accessScopes }: PermissionRules, access: Access, entityType: EntityType, action: EntityActionType): boolean =>
  'visitor' in access || accessScopes.allows(access.scopes, entityType, action);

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
const hidesProductDraft = (row: RowToCheck, actorId: string | undefined, hierarchy: EntityHierarchy): boolean =>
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
 * The grants the roles in `bindings` give on an entity type, access scopes aside.
 * @throws Error for a binding `validateBinding` refuses.
 */
const grantsOf = (rules: PermissionRules, bindings: readonly Binding[], entityType: EntityType): GrantsByAction => {
  const { hierarchy, orderedChannels } = resolveHierarchy(rules.hierarchy);
  const heldRoles = getBindingIndex(bindings).byRole.values();
  return grantsFrom(buildPolicyIndex(rules.policyMatrix, entityType), heldRoles, entityType, orderedChannels(entityType), hierarchy);
};

/** A draft channel shows only where an update grant or a role held on the channel itself reaches it. */
const draftChannelGrants = (update: readonly Grant[], heldRoles: Iterable<RoleChannels>, channelType: ChannelEntityType): Grant[] => [
  ...update,
  ...[...heldRoles].flatMap((held) => (held.channelType === channelType ? [{ channelType, channelIds: held.channelIds, notIn: [] }] : [])),
];

/** The id of a row's home channel, its deepest channel id. */
const homeIdOf = (row: RowToCheck, hierarchy: ResolvedHierarchy['hierarchy']): string | null | undefined =>
  hierarchy
    .getOrderedAncestors(row.entityType)
    .map((channelType) => row.channelIds[channelType])
    .find(Boolean);

/** An entity type's channels, most specific first, and its cells by channel type and role. */
interface TypePolicies {
  channels: ChannelEntityType[];
  policyIndex: PolicyIndex;
}

/** The rules as one engine call reads them. */
interface RulesReader extends ResolvedHierarchy {
  rules: PermissionRules;
  /** Looked up once for every row and actor of the call. */
  policiesOf: (entityType: EntityType) => TypePolicies;
}

const readRules = (rules: PermissionRules): RulesReader => {
  const resolved = resolveHierarchy(rules.hierarchy);
  const byType = new Map<EntityType, TypePolicies>();
  return {
    ...resolved,
    rules,
    policiesOf: (entityType) => {
      const known = byType.get(entityType);
      if (known) return known;
      const policies = { channels: resolved.orderedChannels(entityType), policyIndex: buildPolicyIndex(rules.policyMatrix, entityType) };
      byType.set(entityType, policies);
      return policies;
    },
  };
};

/** Whether `host` is the loaded host row `row` names, homed in the same channel. */
const isBoundHost = (row: RowToCheck, host: RowToCheck | null, { hierarchy, rules }: RulesReader): host is RowToCheck => {
  const hostId = boundHostIdOf(row, rules.productBindings);
  return (
    !!host &&
    !!hostId &&
    host.id === hostId &&
    host.entityType === productBindingOf(row.entityType, rules.productBindings)?.hostProductType &&
    host.channelIds.organization === row.channelIds.organization &&
    homeIdOf(host, hierarchy) === homeIdOf(row, hierarchy)
  );
};

/** Decides one row of an access; `host` is the loaded host row of a bound row, null for any other row. */
type RowDecider<T extends Binding> = (row: RowToCheck, host: RowToCheck | null) => PermissionDecision<T>;

/**
 * Decides rows for one access, building a type's grants at its first row.
 * @throws Error for a binding `validateBinding` refuses.
 */
const deciderFor = <T extends Binding>(reader: RulesReader, access: Access<T>): RowDecider<T> => {
  const { rules, hierarchy, policiesOf } = reader;
  const index = getBindingIndex(bindingsOf(access));
  const actor = conditionActorOf(access);

  const grantsByType = new Map<EntityType, GrantsByAction>();
  const grantsOn = (entityType: EntityType, { channels, policyIndex }: TypePolicies): GrantsByAction => {
    const known = grantsByType.get(entityType);
    if (known) return known;
    const grants = grantsFrom(policyIndex, index.byRole.values(), entityType, channels, hierarchy);
    grantsByType.set(entityType, grants);
    return grants;
  };

  /**
   * A row by the cells of its own type, which refuse a bound row: that row reads where its host row does.
   * A draft product is missing to all but its author.
   * A draft channel is missing to all but an actor whose `draftChannelGrants` reach it.
   */
  const decideByCells = (row: RowToCheck): PermissionDecision<T> => {
    const policies = policiesOf(row.entityType);
    const primaryChannel = policies.channels[0];
    if (primaryChannel === undefined) throw new Error(`[Permission] ${row.entityType} has no channel to check`);

    const primaryChannelId = channelIdAt(row, primaryChannel);
    const membership = (primaryChannelId && index.byChannel.get(`${primaryChannel}:${primaryChannelId}`)?.[0]) || null;

    if (boundHostIdOf(row, rules.productBindings) !== null) return { can: { ...allActionsDenied }, membership };
    if (hidesProductDraft(row, actor.actorId, hierarchy)) return { can: { ...allActionsDenied }, membership };

    const grants = grantsOn(row.entityType, policies);
    const conditionRow = conditionRowOf(row);

    const admits = ({ channelType, channelIds, condition, notIn }: Grant): boolean => {
      const channelId = channelIdAt(row, channelType);
      if (!channelId || !channelIds.has(channelId) || notIn.some((below) => channelIdAt(row, below))) return false;
      return !condition || matchesRowCondition(condition, conditionRow, actor);
    };
    const can: Record<EntityActionType, boolean> = recordFromKeys(
      appConfig.entityActions,
      (action) => grants[action].some(admits) && scopesAllow(rules, access, row.entityType, action),
    );

    // A share widens only a visitor's read, of the one shared row whose link code they present.
    if (rules.visitorViews[row.entityType] && matchesRowCondition('shared', conditionRow, actor)) can.read = true;

    // The grants are asked first: a row they reach needs no `publishedAt`.
    const isChannel = row.entityType === primaryChannel;
    if (isChannel && !draftChannelGrants(grants.update, index.byRole.values(), primaryChannel).some(admits) && isDraftRow(row, hierarchy)) {
      return { can: { ...allActionsDenied }, membership };
    }
    return { can, membership };
  };

  return (row, host) => {
    if (boundHostIdOf(row, rules.productBindings) === null) return decideByCells(row);

    // A bound row reads where its host row does, and takes another action only where the cell of its own type allows it too.
    const own = decideByCells(unboundRow(row, rules.productBindings));
    const hostReads = !hidesProductDraft(row, actor.actorId, hierarchy) && isBoundHost(row, host, reader) && decideByCells(host).can.read;
    if (!hostReads) return { can: { ...allActionsDenied }, membership: own.membership };
    return { can: { ...own.can, read: scopesAllow(rules, access, row.entityType, 'read') }, membership: own.membership };
  };
};

/** A binding that names its organization. */
export interface OrganizationBinding extends Binding {
  organizationId: string;
}

/**
 * Grants for the product or `user` rows the row check admits in one organization, product drafts and bound rows aside.
 * Only that organization's bindings count, and none when the access scopes leave out `<type>:read`.
 * A visitor holds no grant: a share opens one row, never a list.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const readGrantsOf = (
  rules: PermissionRules,
  access: Access<OrganizationBinding>,
  entityType: EntityType,
  organizationId: string,
): Grant[] => {
  if (!scopesAllow(rules, access, entityType, 'read')) return [];
  const inOrganization = ({ channelType, channelId, organizationId: id }: OrganizationBinding) =>
    (channelType === 'organization' ? channelId : id) === organizationId;
  return grantsOf(rules, bindingsOf(access).filter(inOrganization), entityType).read;
};

/** What an actor reads of a channel type, as the grants a channel list turns into SQL. */
export interface ChannelReadGrants {
  read: Grant[];
  /** Set for a drafting type: a draft that `read` reaches shows only where one of these grants reaches it too. */
  drafts?: Grant[];
}

/**
 * What an actor reads of `channelType` in every organization: the rows the row check admits, draft rule included.
 * None when the access scopes leave out `<type>:read`.
 * @throws Error for a binding `validateBinding` refuses.
 */
export const channelReadGrantsOf = (rules: PermissionRules, access: Access, channelType: ChannelEntityType): ChannelReadGrants => {
  if (!scopesAllow(rules, access, channelType, 'read')) return { read: [] };
  const bindings = bindingsOf(access);
  const { read, update } = grantsOf(rules, bindings, channelType);
  if (!resolveHierarchy(rules.hierarchy).hierarchy.canDraft(channelType)) return { read };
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

/**
 * One actor, one row: what the actor's grants and access scopes allow on it.
 * A bound row is readable where `host` is, and takes another action only where the bound type's cell allows it too.
 * A `host` that is missing, not the named row or homed elsewhere denies; drafts follow the draft rule.
 * @see cella/docs/PERMISSIONS.md
 */
export const getDecision = <T extends Binding>(
  rules: PermissionRules,
  access: Access<T>,
  row: RowToCheck,
  host: RowToCheck | null = null,
): PermissionDecision<T> => {
  const reader = readRules(rules);
  validateRowToCheck(row, undefined, reader.hierarchy);
  return deciderFor(reader, access)(row, host);
};

/**
 * One actor, many rows, in one engine pass; a bound row decides as in `getDecision`, through its host in `hosts`.
 * `hosts` is keyed by host id: a bound row whose host is absent is refused.
 * @returns One decision per row, in their order.
 */
export const getDecisionsPerRow = <T extends Binding>(
  rules: PermissionRules,
  access: Access<T>,
  rows: RowToCheck[],
  hosts: ReadonlyMap<string, RowToCheck> = new Map(),
): PermissionDecision<T>[] => {
  // An empty batch decides nothing and validates no binding.
  if (rows.length === 0) return [];

  const reader = readRules(rules);
  rows.forEach((row, i) => {
    validateRowToCheck(row, i, reader.hierarchy);
  });
  const decide = deciderFor(reader, access);
  return rows.map((row) => {
    const hostId = boundHostIdOf(row, rules.productBindings);
    return decide(row, (hostId && hosts.get(hostId)) || null);
  });
};

/**
 * Many actors, one row (a bound row decides as in `getDecision`).
 * An access whose bindings fail `validateBinding` is denied everything without failing the rest.
 * @returns One action record per access, in their order.
 */
export const getDecisionsForAccesses = (
  rules: PermissionRules,
  accesses: Access[],
  row: RowToCheck,
  host: RowToCheck | null = null,
): Record<EntityActionType, boolean>[] => {
  const reader = readRules(rules);
  validateRowToCheck(row, undefined, reader.hierarchy);

  return accesses.map((access) => {
    let decide: RowDecider<Binding>;
    try {
      decide = deciderFor(reader, access);
    } catch {
      return allActionsDenied;
    }
    return decide(row, host).can;
  });
};
