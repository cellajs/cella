// review:unreviewed

import type { RequiredAncestorIdsOf } from '../../types.ts';
import { entityIdColumnKey } from './entity-id-column.ts';

type RoleRegistry<T extends readonly string[]> = { readonly all: T } & { readonly [K in T[number]]: K };

/** A frozen registry of the app's role names: each role under its own name, and `all` in the given order. */
export function createRoleRegistry<const T extends readonly string[]>(roleNames: T): RoleRegistry<T> {
  return Object.freeze({ all: roleNames, ...Object.fromEntries(roleNames.map((role) => [role, role])) }) as RoleRegistry<T>;
}

/** The organization's last role in a hierarchy with a channel below it; the template sets its cells. */
export const participantRole = 'participant';

/** A declared channel as a type; a hierarchy's type holds the union of them. */
interface DeclaredChannel {
  name: string;
  /** `null` for the organization. */
  parent: string | null;
  /** The union of its roles. */
  role: string;
}

/** A declared product as a type; a hierarchy's type holds the union of them. */
interface DeclaredProduct {
  name: string;
  parent: string;
  /** The union of ancestors its rows may omit, `never` for none. */
  nullable: string;
}

/**
 * The roles of the channels whose name overlaps `T`: one channel's own for a literal, every channel's for a plain `string`.
 * `Extract` finds none in an injected hierarchy, whose channel names are plain `string`.
 */
type RoleOf<TChannel extends DeclaredChannel, T extends string> = TChannel extends DeclaredChannel
  ? T & TChannel['name'] extends never
    ? never
    : TChannel['role']
  : never;

/** A row's non-null ancestor. */
export interface ResolvedAncestor<TChannelName extends string = string> {
  /** Ancestor channel type. */
  type: TChannelName;
  id: string;
}

/** A row as the `resolve` members read it: its own id and its ancestor id columns, loosely typed. */
type AncestorIds<TChannelName extends string> = { readonly [K in `${TChannelName}Id` | 'id']?: unknown };

/** `AncestorIds` with every ancestor id column of `TEntityType` required, where the call knows the one type. */
type RowOf<TChannel extends DeclaredChannel, TProduct extends DeclaredProduct, TEntityType extends string> = AncestorIds<TChannel['name']> &
  RequiredAncestorIdsOf<TChannel | TProduct, TEntityType>;

interface UserEntry {
  kind: 'user';
}
/** NoInfer: `roles` alone decides `TRole`, and `elevated` and `prepareRoles` accept only declared roles. */
interface ChannelEntry<TRole extends string = string> {
  kind: 'channel';
  parent: string | null;
  roles: readonly TRole[];
  /** Roles whose product grants cover the channel's subtree; other roles grant only rows homed at this channel. */
  elevated?: readonly NoInfer<TRole>[];
  /** Lets the channel start as a draft; invitations for `prepareRoles` go out at once, the rest when published. */
  drafts?: { prepareRoles: readonly NoInfer<TRole>[] };
}
interface ProductEntry {
  kind: 'product';
  parent: string;
  nullableAncestors?: readonly string[];
  drafts?: true;
}
type EntityEntry = UserEntry | ChannelEntry | ProductEntry;
type Entities = ReadonlyMap<string, EntityEntry>;

type ChannelOptions<TRole extends string> = Omit<ChannelEntry<TRole>, 'kind' | 'parent'>;

/**
 * Chain calls to declare the entities below the organization, then call build(). @see cella/docs/PERMISSIONS.md
 * @typeParam TRegistryRole - The roles in the registry.
 * @typeParam TChannel - The channels declared so far.
 * @typeParam TProduct - The products declared so far.
 */
interface HierarchyBuilder<TRegistryRole extends string, TChannel extends DeclaredChannel, TProduct extends DeclaredProduct> {
  /** A channel below the organization. */
  channel: <TName extends string, TParent extends TChannel['name'], TRole extends TRegistryRole>(
    name: TName,
    options: ChannelOptions<TRole> & { parent: TParent },
  ) => HierarchyBuilder<TRegistryRole, TChannel | { name: TName; parent: TParent; role: TRole }, TProduct>;

  /**
   * `parent` is the home channel, with a non-null id column; `nullableAncestors` lets a row attach above `parent`.
   * With `drafts`, a row is its author's alone until published, and its table must carry `publishedAt`.
   */
  product: <TName extends string, TParent extends TChannel['name'], TNullable extends TChannel['name'] = never>(
    name: TName,
    options: { parent: TParent; nullableAncestors?: readonly TNullable[]; drafts?: true },
  ) => HierarchyBuilder<TRegistryRole, TChannel, TProduct | { name: TName; parent: TParent; nullable: TNullable }>;

  build: () => EntityHierarchy<TChannel, TProduct>;
}

/** The start of a declaration: the organization comes first, and once. */
interface HierarchyStart<TRegistryRole extends string> {
  /** One per tenant; every other channel and product sits below it. */
  organization: <TRole extends TRegistryRole>(
    options: ChannelOptions<TRole>,
  ) => HierarchyBuilder<TRegistryRole, { name: 'organization'; parent: null; role: TRole }, never>;
}

/** A builder over the entities declared so far; each declaration returns a new builder. */
function hierarchyBuilder<TRegistryRole extends string, TChannel extends DeclaredChannel, TProduct extends DeclaredProduct>(
  registryRoles: readonly TRegistryRole[],
  entities: Entities,
): HierarchyBuilder<TRegistryRole, TChannel, TProduct> {
  const withEntity = (name: string, entry: ChannelEntry | ProductEntry): Entities => {
    validateEntity(name, entry, entities, registryRoles);
    return new Map(entities).set(name, entry);
  };
  return {
    channel: (name, options) => hierarchyBuilder(registryRoles, withEntity(name, { kind: 'channel', ...options })),
    product: (name, options) => hierarchyBuilder(registryRoles, withEntity(name, { kind: 'product', ...options })),
    build: () => {
      validateParticipant(entities);
      return new EntityHierarchy(entities);
    },
  };
}

/** Starts an app's hierarchy declaration over its role registry. `user` takes no declaration: every hierarchy holds it. */
export function createEntityHierarchy<TRegistryRole extends string>(roles: { all: readonly TRegistryRole[] }): HierarchyStart<TRegistryRole> {
  return {
    organization: (options) => {
      const organization: ChannelEntry = { kind: 'channel', parent: null, ...options };
      validateChannelRoles('organization', organization, roles.all);
      const entities: [string, EntityEntry][] = [
        ['user', { kind: 'user' }],
        ['organization', organization],
      ];
      return hierarchyBuilder(roles.all, new Map(entities));
    },
  };
}

/**
 * A built entity hierarchy: its methods are arrow fields to keep `this` when destructured.
 * A `get` member reads the declaration and a `resolve` member reads a row.
 * The defaults are an injected hierarchy's, which `resolveHierarchy` narrows.
 */
export class EntityHierarchy<TChannel extends DeclaredChannel = DeclaredChannel, TProduct extends DeclaredProduct = DeclaredProduct> {
  /** The declaration as types, with no runtime value. */
  declare readonly _channel: TChannel;
  declare readonly _product: TProduct;

  private readonly factsByType: ReadonlyMap<string, EntityFacts>;

  /** Every list is in declaration order: a parent comes before its children. */
  readonly allTypes: readonly ('user' | TChannel['name'] | TProduct['name'])[];
  readonly channelTypes: readonly TChannel['name'][];
  readonly channelTypesBelowOrganization: readonly Exclude<TChannel['name'], 'organization'>[];
  readonly productTypes: readonly TProduct['name'][];

  constructor(entities: Entities) {
    this.factsByType = new Map([...entities.keys()].map((type) => [type, resolveFacts(type, entities)]));
    // Casts: the map's keys are `string`, and the type parameters list the names it was declared with.
    this.allTypes = Object.freeze([...entities.keys()] as ('user' | TChannel['name'] | TProduct['name'])[]);
    this.channelTypes = Object.freeze(this.allTypes.filter(this.isChannel));
    this.channelTypesBelowOrganization = Object.freeze(
      this.channelTypes.filter((type): type is Exclude<TChannel['name'], 'organization'> => type !== 'organization'),
    );
    this.productTypes = Object.freeze(this.allTypes.filter(this.isProduct));
    Object.freeze(this);
  }

  // Cast: the one place a type name brings the declared channel, product and role names to its facts.
  private readonly facts = <T extends string>(entityType: T) =>
    (this.factsByType.get(entityType) ?? undeclared) as EntityFacts<TChannel['name'], TProduct['name'], RoleOf<TChannel, T>>;

  readonly isChannel = (entityType: string | null | undefined): entityType is TChannel['name'] =>
    !!entityType && this.facts(entityType).kind === 'channel';

  readonly isProduct = (entityType: string | null | undefined): entityType is TProduct['name'] =>
    !!entityType && this.facts(entityType).kind === 'product';

  readonly canDraft = (entityType: string) => this.facts(entityType).canDraft;

  /** Empty for non-channel types. */
  readonly getRoles = <T extends string>(channelType: T) => this.facts(channelType).roles;

  /** {@link getRoles} without `participant`: the roles an invitation, service account or API key form offers. */
  readonly getInviteRoles = <T extends string>(channelType: T) => this.facts(channelType).inviteRoles;

  /** Roles invited at once while the channel is a draft; empty when it declares no `drafts`. */
  readonly getPrepareRoles = <T extends string>(channelType: T) => this.facts(channelType).prepareRoles;

  /**
   * The first declared role: a channel declares its roles most to least privileged.
   * @throws Error for a type that is not a channel.
   */
  readonly getMostPrivilegedRole = <T extends string>(channelType: T) => requireRole(this.getRoles(channelType).at(0), channelType);

  /**
   * The last declared role: the one every inviter may assign.
   * @throws Error for a type that is not a channel.
   */
  readonly getLeastPrivilegedRole = <T extends string>(channelType: T) => requireRole(this.getRoles(channelType).at(-1), channelType);

  /**
   * The last of {@link getInviteRoles}: the role a form preselects.
   * @throws Error for a type that is not a channel.
   */
  readonly getLeastInviteRole = <T extends string>(channelType: T) => requireRole(this.getInviteRoles(channelType).at(-1), channelType);

  /** Whether `role` ranks above `other` in declaration order; an undeclared role or null ranks last. */
  readonly outranks = (channelType: string, role: string, other: string | null): boolean => {
    const roles: readonly (string | null)[] = this.getRoles(channelType);
    const rank = (value: string | null) => (roles.includes(value) ? roles.indexOf(value) : roles.length);
    return rank(role) < rank(other);
  };

  /** Whether the role's product grants cover the channel's subtree; any other role grants only rows homed at the channel. */
  readonly isElevated = (channelType: string, role: string) => this.facts(channelType).elevatedRoles.includes(role);

  /** Null for the organization and for user. */
  readonly getParent = (entityType: string) => this.facts(entityType).ancestors.at(0) ?? null;

  /** Most-specific first, the organization last. */
  readonly getOrderedAncestors = (entityType: string) => this.facts(entityType).ancestors;

  /** The ancestors a product row may attach above: their id columns are nullable. Empty for a channel. */
  readonly getNullableAncestors = (productType: string) => this.facts(productType).nullableAncestors;

  /** The channels a product row can be homed at: its ancestors from the parent up to the first non-nullable one, inclusive. */
  readonly getPossibleHomeChannels = (productType: string) => this.facts(productType).possibleHomes;

  /** Breadth-first. */
  readonly getOrderedDescendants = (channelType: string) => this.facts(channelType).descendants;

  /**
   * The row's non-null ancestors, most-specific first, the organization last. An optimistic row holds `''` for an id it does not know yet.
   * @throws Error when the row lacks an ancestor id column: a narrowed select must not read as a row homed higher up.
   */
  readonly resolveNonNullAncestors = <T extends string>(entityType: T, row: RowOf<TChannel, TProduct, T>): ResolvedAncestor<TChannel['name']>[] =>
    this.getOrderedAncestors(entityType).flatMap((type) => {
      const key = entityIdColumnKey(type);
      const id = row[key];
      if (id === null || id === '') return [];
      if (typeof id !== 'string')
        throw new Error(`[Hierarchy] A ${entityType} row without ${key}: null means no such ancestor, so every row carries it.`);
      return [{ type, id }];
    });

  /** The row's home channel id: its deepest non-null ancestor id, or null when every ancestor id is null. */
  readonly resolveHomeId = <T extends string>(entityType: T, row: RowOf<TChannel, TProduct, T>): string | null =>
    this.resolveNonNullAncestors(entityType, row).at(0)?.id ?? null;

  readonly isAtOrInside = <T extends string>(entityType: T, row: RowOf<TChannel, TProduct, T>, channelId: string): boolean =>
    row.id === channelId || this.getOrderedAncestors(entityType).some((type) => row[entityIdColumnKey(type)] === channelId);

  /** Ancestor id columns for a new `entityType` row homed at `channel`; null when `channelType` is not its ancestor. */
  readonly resolveAncestorIdsAt = (
    entityType: string,
    channelType: string,
    channel: AncestorIds<TChannel['name']>,
  ): Record<string, string | null> | null => {
    const ancestors = this.getOrderedAncestors(entityType);
    const depth = this.isChannel(channelType) ? ancestors.indexOf(channelType) : -1;
    if (depth === -1) return null;

    const ids: Record<string, string | null> = {};
    for (const [i, type] of ancestors.entries()) {
      const key = entityIdColumnKey(type);
      // The levels between the row and its home stay empty; the channel holds its own id in `id`.
      const id = i < depth ? null : type === channelType ? channel.id : channel[key];
      if (id === null || typeof id === 'string') ids[key] = id;
    }
    return ids;
  };

  /**
   * The row's path, organization first: its non-null ancestor ids, and for a channel its own id last.
   * Null without an organization id, and for a channel row without its own id.
   */
  readonly resolvePath = <T extends string>(entityType: T, row: RowOf<TChannel, TProduct, T>): string | null => {
    const ancestors = this.resolveNonNullAncestors(entityType, row);
    if (entityType !== 'organization' && ancestors.at(-1)?.type !== 'organization') return null;
    const ids = ancestors.map(({ id }) => id).toReversed();
    if (!this.isChannel(entityType)) return ids.join('/');
    return typeof row.id === 'string' && row.id ? [...ids, row.id].join('/') : null;
  };
}

/** The strict ancestor chain of `entityType`, most-specific first, the organization last. */
function ancestorsOf(entityType: string, entities: Entities): string[] {
  const entry = entities.get(entityType);
  if (!entry || entry.kind === 'user' || entry.parent === null) return [];
  return [entry.parent, ...ancestorsOf(entry.parent, entities)];
}

function childrenOf(entityType: string, entities: Entities): string[] {
  return [...entities].flatMap(([name, entry]) => (entry.kind !== 'user' && entry.parent === entityType ? [name] : []));
}

/** Every type below `entityType`, breadth-first. */
function descendantsOf(entityType: string, entities: Entities): string[] {
  const descendants = childrenOf(entityType, entities);
  // The array iterator also visits the children pushed while it runs.
  for (const descendant of descendants) descendants.push(...childrenOf(descendant, entities));
  return descendants;
}

/** Everything the hierarchy knows about one entity type; a list that does not apply to its kind is empty. */
interface EntityFacts<TChannelName extends string = string, TProductName extends string = string, TRole extends string = string> {
  kind: EntityEntry['kind'] | undefined;
  canDraft: boolean;
  roles: readonly TRole[];
  inviteRoles: readonly Exclude<TRole, typeof participantRole>[];
  prepareRoles: readonly TRole[];
  elevatedRoles: readonly string[];
  ancestors: readonly TChannelName[];
  nullableAncestors: readonly TChannelName[];
  possibleHomes: readonly TChannelName[];
  descendants: readonly (TChannelName | TProductName)[];
}

/** Resolves one type once every entity is declared: its children come after it. */
function resolveFacts(entityType: string, entities: Entities): EntityFacts {
  const entry = entities.get(entityType);
  const channel = entry?.kind === 'channel' ? entry : undefined;
  const product = entry?.kind === 'product' ? entry : undefined;
  const roles = channel?.roles ?? [];
  const ancestors = ancestorsOf(entityType, entities);
  const nullableAncestors = product?.nullableAncestors ?? [];
  const nearestRequired = ancestors.findIndex((ancestor) => !nullableAncestors.includes(ancestor));
  return {
    kind: entry?.kind,
    canDraft: !!(channel ?? product)?.drafts,
    roles,
    inviteRoles: Object.freeze(roles.filter((role) => role !== participantRole)),
    prepareRoles: channel?.drafts?.prepareRoles ?? [],
    elevatedRoles: channel?.elevated ?? [],
    ancestors: Object.freeze(ancestors),
    nullableAncestors,
    possibleHomes: Object.freeze(ancestors.slice(0, nearestRequired + 1)),
    descendants: Object.freeze(descendantsOf(entityType, entities)),
  };
}

/** The facts of a type the hierarchy does not declare. */
const undeclared = resolveFacts('', new Map());

function requireRole<TRole extends string>(role: TRole | undefined, channelType: string): TRole {
  if (!role) throw new Error(`Entity type '${channelType}' is not a channel or declares no roles`);
  return role;
}

/** Checks one declaration against the entities declared before it. */
function validateEntity(name: string, entry: ChannelEntry | ProductEntry, entities: Entities, registryRoles: readonly string[]): void {
  if (entities.has(name)) throw new Error(`EntityHierarchy: entity "${name}" already defined`);
  validateParent(name, entry, entities);
  if (entry.kind === 'channel') validateChannelRoles(name, entry, registryRoles);
  else validateNullableAncestors(name, entry, entities);
}

function validateParent(name: string, { kind, parent }: ChannelEntry | ProductEntry, entities: Entities): void {
  const parentKind = parent === null ? undefined : entities.get(parent)?.kind;
  if (!parentKind) {
    throw new Error(`EntityHierarchy: ${kind} "${name}" references unknown parent "${parent}". Parents must be defined before children.`);
  }
  if (parentKind !== 'channel') {
    throw new Error(`EntityHierarchy: ${kind} "${name}" parent "${parent}" must be a channel entity, but it is a ${parentKind} entity.`);
  }
}

function validateChannelRoles(name: string, { roles, elevated = [], drafts }: ChannelEntry, registryRoles: readonly string[]): void {
  const requireKnown = (used: readonly string[], known: readonly string[], problem: string, knownLabel: string) => {
    const unknown = used.find((role) => !known.includes(role));
    if (unknown !== undefined) throw new Error(`EntityHierarchy: channel "${name}" ${problem} "${unknown}". ${knownLabel}: ${known.join(', ')}`);
  };
  if (roles.length === 0) throw new Error(`EntityHierarchy: channel "${name}" must have at least one role`);
  requireKnown(roles, registryRoles, 'has invalid role', 'Valid roles');
  requireKnown(elevated, roles, 'elevates unknown role', 'Own roles');
  if (!drafts) return;
  // A draft nobody can be invited to prepare stays empty.
  if (drafts.prepareRoles.length === 0) throw new Error(`EntityHierarchy: channel "${name}" declares drafts without prepareRoles`);
  requireKnown(drafts.prepareRoles, roles, 'lists unknown prepare role', 'Own roles');
}

/** The organization id stays non-null: counters, seq scoping and permissions need it. */
function validateNullableAncestors(name: string, { parent, nullableAncestors = [] }: ProductEntry, entities: Entities): void {
  const chain = [parent, ...ancestorsOf(parent, entities)];
  for (const [i, ancestor] of nullableAncestors.entries()) {
    const invalid = (problem: string) => new Error(`EntityHierarchy: product "${name}" ${problem}`);
    if (nullableAncestors.indexOf(ancestor) !== i) throw invalid(`has duplicate nullableAncestor "${ancestor}"`);
    if (!chain.includes(ancestor)) throw invalid(`nullableAncestor "${ancestor}" is not an ancestor. Ancestor chain: ${chain.join(' > ')}.`);
    if (ancestor === 'organization') throw invalid(`nullableAncestor "${ancestor}" is the organization and must stay non-null.`);
  }
}

/** `participant` is the organization's last role once a channel sits below it, and no other channel's role. */
function validateParticipant(entities: Entities): void {
  const channels = [...entities].flatMap(([name, entry]) => (entry.kind === 'channel' ? [{ name, ...entry }] : []));
  const channelBelow = channels.some(({ parent }) => parent !== null);
  for (const { name, parent, roles, elevated, drafts } of channels) {
    const position = roles.indexOf(participantRole);
    if (parent !== null) {
      if (position < 0) continue;
      throw new Error(
        `EntityHierarchy: channel "${name}" declares "${participantRole}", a role only the organization declares. Remove it from its roles.`,
      );
    }
    if (!channelBelow && position >= 0) {
      throw new Error(
        `EntityHierarchy: the organization declares "${participantRole}" without a channel below it. ` +
          'Remove the role, or declare a channel below the organization.',
      );
    }
    if (channelBelow && position !== roles.length - 1) {
      throw new Error(
        `EntityHierarchy: an organization with a channel below it declares "${participantRole}" as its last role. ` +
          `Add "${participantRole}" to the role registry and end the organization's roles with it.`,
      );
    }
    if (channelBelow && roles.length < 2) {
      throw new Error(`EntityHierarchy: the organization declares only "${participantRole}". Declare a role above it.`);
    }
    if (elevated?.includes(participantRole) || drafts?.prepareRoles.includes(participantRole)) {
      throw new Error(
        `EntityHierarchy: "${participantRole}" holds no product grants and prepares no drafts. Remove it from elevated and prepareRoles.`,
      );
    }
  }
}
