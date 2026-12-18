// review:unreviewed

import { entityIdColumnKey, entityIdColumnName } from './entity-id-column.ts';

type RoleRegistry<T extends readonly string[]> = { readonly all: T } & { readonly [K in T[number]]: K };

/** A frozen registry of the app's role names: each role under its own name, and `all` in the given order. */
export function createRoleRegistry<const T extends readonly string[]>(roleNames: T): RoleRegistry<T> {
  return Object.freeze({ all: roleNames, ...Object.fromEntries(roleNames.map((role) => [role, role])) }) as RoleRegistry<T>;
}

export type RoleFromRegistry<R extends { all: readonly string[] }> = R['all'][number];

/** The roles a channel declared, or every registry role for a type the map does not name. */
export type DeclaredChannelRole<TRoleMap, TRoles extends { all: readonly string[] }, T extends string> = T extends keyof TRoleMap
  ? TRoleMap[T]
  : RoleFromRegistry<TRoles>;

export type EntityKind = 'user' | 'channel' | 'product';

/** A row's non-null ancestor. */
export interface ResolvedAncestor<C extends string = string> {
  /** Ancestor channel type. */
  type: C;
  idColumn: `${C}Id`;
  id: string;
}

interface UserEntry {
  kind: 'user';
}
interface ChannelEntry<R extends string = string> {
  kind: 'channel';
  parent: string | null;
  roles: readonly R[];
  /** Only the organization's entry names one. */
  broughtAlongRole?: string;
  elevated?: readonly string[];
  drafts?: ChannelDrafts;
  defaultRole?: string;
}
interface ChannelDrafts<R extends string = string> {
  prepareRoles: readonly R[];
}
interface ProductEntry {
  kind: 'product';
  parent: string;
  nullableAncestors?: readonly string[];
  drafts?: true;
}
type EntityEntry = UserEntry | ChannelEntry | ProductEntry;

/**
 * Chain calls to declare entities, then call build(). @see README.md
 * @typeParam TRoles - The role registry `createRoleRegistry` builds.
 * @typeParam TChannels - The channel types declared so far.
 * @typeParam TProducts - The product types declared so far.
 * @typeParam TParentMap - Each type declared so far to its parent channel type, `null` for the organization.
 * @typeParam TNullableMap - Each product type declared so far to the union of its nullable ancestors.
 * @typeParam TRoleMap - Each channel type declared so far to the union of its roles.
 */
class EntityHierarchyBuilder<
  TRoles extends { all: readonly string[] },
  TChannels extends string = never,
  TProducts extends string = never,
  TParentMap extends Record<string, string | null> = Record<never, never>,
  TNullableMap extends Record<string, string> = Record<never, never>,
  TRoleMap extends Record<string, string> = Record<never, never>,
> {
  private readonly entities: Map<string, EntityEntry>;
  private readonly roles: TRoles;

  constructor(roles: TRoles, entities?: ReadonlyMap<string, EntityEntry>) {
    this.roles = roles;
    this.entities = new Map(entities);
  }

  /** Copy and extend, so chaining stays immutable and cast-free. */
  private withEntity(name: string, entry: EntityEntry): Map<string, EntityEntry> {
    const entities = new Map(this.entities);
    entities.set(name, entry);
    return entities;
  }

  /** Required exactly once before build(). */
  user(): EntityHierarchyBuilder<TRoles, TChannels, TProducts, TParentMap, TNullableMap, TRoleMap> {
    if (this.entities.has('user')) throw new Error('EntityHierarchy: user() can only be called once');
    return new EntityHierarchyBuilder<TRoles, TChannels, TProducts, TParentMap, TNullableMap, TRoleMap>(
      this.roles,
      this.withEntity('user', { kind: 'user' }),
    );
  }

  /** The tenant spine: required exactly once, before any other channel. */
  organization<const TChannelRoles extends readonly RoleFromRegistry<TRoles>[]>(options: {
    roles: TChannelRoles;
    /** Roles whose product grants cover the whole organization. */
    elevated?: readonly TChannelRoles[number][];
    /** Lets an organization start as a draft; see {@link channel}. */
    drafts?: ChannelDrafts<TChannelRoles[number]>;
    /** The role the invite and API key forms preselect; see {@link channel}. */
    defaultRole?: TChannelRoles[number];
    /** The role of the organization membership that a membership in a channel below brings along: the last of `roles`. */
    broughtAlongRole?: TChannelRoles[number];
  }): EntityHierarchyBuilder<
    TRoles,
    TChannels | 'organization',
    TProducts,
    TParentMap & { organization: null },
    TNullableMap,
    TRoleMap & { organization: TChannelRoles[number] }
  > {
    this.validateName('organization');
    this.validateRoles('organization', options.roles);
    this.validateElevated('organization', options.roles, options.elevated);
    this.validateDrafts('organization', options.roles, options.drafts);
    this.validateDefaultRole('organization', options.roles, options.defaultRole);
    this.validateBroughtAlongRole(options.roles, options.broughtAlongRole);
    return new EntityHierarchyBuilder<
      TRoles,
      TChannels | 'organization',
      TProducts,
      TParentMap & { organization: null },
      TNullableMap,
      TRoleMap & { organization: TChannelRoles[number] }
    >(
      this.roles,
      this.withEntity('organization', {
        kind: 'channel',
        parent: null,
        roles: options.roles,
        elevated: options.elevated,
        drafts: options.drafts,
        defaultRole: options.defaultRole,
        broughtAlongRole: options.broughtAlongRole,
      }),
    );
  }

  /** A channel below the organization. */
  channel<TName extends string, TParent extends TChannels, const TChannelRoles extends readonly RoleFromRegistry<TRoles>[]>(
    name: TName,
    options: {
      parent: TParent;
      roles: TChannelRoles;
      /** Roles whose product grants cover the channel's subtree; other roles grant only rows homed at this channel. */
      elevated?: readonly TChannelRoles[number][];
      /** Lets the channel start as a draft; invitations for `prepareRoles` go out at once, the rest when published. */
      drafts?: ChannelDrafts<TChannelRoles[number]>;
      /** The role a form preselects, by default the least privileged one; the server never reads it. */
      defaultRole?: TChannelRoles[number];
    },
  ): EntityHierarchyBuilder<
    TRoles,
    TChannels | TName,
    TProducts,
    TParentMap & { [K in TName]: TParent },
    TNullableMap,
    TRoleMap & { [K in TName]: TChannelRoles[number] }
  > {
    if (name === 'organization') {
      throw new Error('EntityHierarchy: "organization" is the spine, declare it with organization()');
    }
    this.validateName(name);
    this.validateParent(name, options.parent, 'channel');
    this.validateBringsAlong(name);
    this.validateRoles(name, options.roles);
    this.validateElevated(name, options.roles, options.elevated);
    this.validateDrafts(name, options.roles, options.drafts);
    this.validateDefaultRole(name, options.roles, options.defaultRole);
    return new EntityHierarchyBuilder<
      TRoles,
      TChannels | TName,
      TProducts,
      TParentMap & { [K in TName]: TParent },
      TNullableMap,
      TRoleMap & { [K in TName]: TChannelRoles[number] }
    >(
      this.roles,
      this.withEntity(name, {
        kind: 'channel',
        parent: options.parent,
        roles: options.roles,
        elevated: options.elevated,
        drafts: options.drafts,
        defaultRole: options.defaultRole,
      }),
    );
  }

  private validateDefaultRole(name: string, roles: readonly string[], defaultRole?: string): void {
    if (defaultRole === undefined || roles.includes(defaultRole)) return;
    throw new Error(`EntityHierarchy: channel "${name}" names unknown default role "${defaultRole}". Own roles: ${roles.join(', ')}`);
  }

  /** At least one prepare role, each one of the channel's own: a draft nobody can be invited to prepare stays empty. */
  private validateDrafts(name: string, roles: readonly string[], drafts?: ChannelDrafts): void {
    if (!drafts) return;
    if (drafts.prepareRoles.length === 0) throw new Error(`EntityHierarchy: channel "${name}" declares drafts without prepareRoles`);
    for (const role of drafts.prepareRoles) {
      if (!roles.includes(role)) {
        throw new Error(`EntityHierarchy: channel "${name}" lists unknown prepare role "${role}". Own roles: ${roles.join(', ')}`);
      }
    }
  }

  private validateElevated(name: string, roles: readonly string[], elevated?: readonly string[]): void {
    if (!elevated) return;
    for (const role of elevated) {
      if (!roles.includes(role)) {
        throw new Error(`EntityHierarchy: channel "${name}" elevates unknown role "${role}". Own roles: ${roles.join(', ')}`);
      }
    }
  }

  /** Every inviter may assign a channel's last role, whatever their own: an invitation below brings along no other. */
  private validateBroughtAlongRole(roles: readonly string[], broughtAlongRole?: string): void {
    const last = roles[roles.length - 1];
    if (broughtAlongRole === undefined || broughtAlongRole === last) return;
    throw new Error(
      `EntityHierarchy: the organization brings along "${broughtAlongRole}", which is not its last role "${last}". ` +
        'Declare the brought-along role last: every inviter of a channel below hands it out.',
    );
  }

  private validateBringsAlong(name: string): void {
    const organization = this.entities.get('organization');
    if (organization?.kind === 'channel' && organization.broughtAlongRole !== undefined) return;
    throw new Error(
      `EntityHierarchy: channel "${name}" is below an organization that names no broughtAlongRole. ` +
        `Add it to organization(): a membership in "${name}" brings along an organization membership at that role.`,
    );
  }

  /**
   * `parent` is the home channel, with a non-null id column; `nullableAncestors` lets a row attach above `parent`.
   * With `drafts`, a row is its author's alone until published, and its table must carry `publishedAt`.
   * @see README.md
   */
  product<TName extends string, TParent extends TChannels, const TNullableAncestors extends readonly TChannels[] = []>(
    name: TName,
    options: { parent: TParent; nullableAncestors?: TNullableAncestors; drafts?: true },
  ): EntityHierarchyBuilder<
    TRoles,
    TChannels,
    TProducts | TName,
    TParentMap & { [K in TName]: TParent },
    TNullableMap & { [K in TName]: TNullableAncestors[number] },
    TRoleMap
  > {
    this.validateName(name);
    this.validateParent(name, options.parent, 'product');
    this.validateNullableAncestors(name, options.parent, options.nullableAncestors);
    return new EntityHierarchyBuilder<
      TRoles,
      TChannels,
      TProducts | TName,
      TParentMap & { [K in TName]: TParent },
      TNullableMap & { [K in TName]: TNullableAncestors[number] },
      TRoleMap
    >(
      this.roles,
      this.withEntity(name, {
        kind: 'product',
        parent: options.parent,
        nullableAncestors: options.nullableAncestors,
        drafts: options.drafts,
      }),
    );
  }

  build(): EntityHierarchy<TRoles, TChannels, TProducts, TParentMap, TNullableMap, TRoleMap> {
    if (!this.entities.has('user')) throw new Error('EntityHierarchy: user() must be called before build()');
    if (!this.entities.has('organization')) throw new Error('EntityHierarchy: organization channel is required');
    return new EntityHierarchy(this.roles, this.entities);
  }

  private validateName(name: string): void {
    if (this.entities.has(name)) throw new Error(`EntityHierarchy: entity "${name}" already defined`);
    if (name === 'user') throw new Error('EntityHierarchy: "user" is reserved, use user() method');
  }

  private validateParent(name: string, parent: string, kind: 'channel' | 'product'): void {
    const parentEntry = this.entities.get(parent);
    if (!parentEntry) {
      throw new Error(`EntityHierarchy: ${kind} "${name}" references unknown parent "${parent}". Parents must be defined before children.`);
    }
    if (parentEntry.kind !== 'channel') {
      throw new Error(`EntityHierarchy: ${kind} "${name}" parent "${parent}" must be a channel entity, but it is a ${parentEntry.kind} entity.`);
    }
  }

  private validateRoles(name: string, roles: readonly string[]): void {
    if (roles.length === 0) throw new Error(`EntityHierarchy: channel "${name}" must have at least one role`);

    const validRoles = new Set(this.roles.all);
    for (const role of roles) {
      if (!validRoles.has(role)) {
        throw new Error(`EntityHierarchy: channel "${name}" has invalid role "${role}". Valid roles: ${[...validRoles].join(', ')}`);
      }
    }
  }

  /** The strict chain from `parent` up to the organization, as declared so far. */
  private ancestorChain(parent: string): string[] {
    const chain: string[] = [];
    for (let current: string | null = parent; current !== null; ) {
      chain.push(current);
      const entry = this.entities.get(current);
      current = entry && entry.kind !== 'user' ? entry.parent : null;
    }
    return chain;
  }

  /** The organization id stays non-null: counters, seq scoping and permissions need it. */
  private validateNullableAncestors(name: string, parent: string, nullableAncestors?: readonly string[]): void {
    if (!nullableAncestors?.length) return;

    const chain = this.ancestorChain(parent);
    const seen = new Set<string>();
    for (const ancestor of nullableAncestors) {
      if (seen.has(ancestor)) {
        throw new Error(`EntityHierarchy: product "${name}" has duplicate nullableAncestor "${ancestor}"`);
      }
      seen.add(ancestor);

      if (!chain.includes(ancestor)) {
        throw new Error(
          `EntityHierarchy: product "${name}" nullableAncestor "${ancestor}" is not an ancestor. Ancestor chain: ${chain.join(' > ')}.`,
        );
      }
      if (ancestor === 'organization') {
        throw new Error(`EntityHierarchy: product "${name}" nullableAncestor "${ancestor}" is the organization and must stay non-null.`);
      }
    }
  }
}

/**
 * A built entity hierarchy: its methods are arrow fields to keep `this` when destructured.
 * The defaults are an injected hierarchy's, which `resolveHierarchy` narrows.
 * @typeParam TRoles - The role registry `createRoleRegistry` builds.
 * @typeParam TChannels - The channel types, the organization included.
 * @typeParam TProducts - The product types.
 * @typeParam TParentMap - Each channel and product type to its parent channel type, `null` for the organization.
 * @typeParam TNullableMap - Each product type to the union of the ancestors its rows may leave unset, `never` for none.
 * @typeParam TRoleMap - Each channel type to the union of its roles.
 */
export class EntityHierarchy<
  TRoles extends { all: readonly string[] } = { all: readonly string[] },
  TChannels extends string = string,
  TProducts extends string = string,
  TParentMap extends Record<string, string | null> = Record<string, string | null>,
  TNullableMap extends Record<string, string> = Record<string, string>,
  TRoleMap extends Record<string, string> = Record<string, string>,
> {
  /** Phantom carriers of the generics: type-only, with no runtime value. */
  declare readonly _parentMap: TParentMap;
  declare readonly _nullableMap: TNullableMap;
  declare readonly _roleMap: TRoleMap;

  private readonly entities: ReadonlyMap<string, EntityEntry>;
  private readonly ancestorCache = new Map<string, readonly string[]>();
  private readonly descendantsCache = new Map<string, readonly (TChannels | TProducts)[]>();

  readonly roles: TRoles;
  readonly channelTypes: readonly TChannels[];
  readonly productTypes: readonly TProducts[];
  readonly allTypes: readonly ('user' | TChannels | TProducts)[];
  readonly idColumnKeys: { readonly [K in 'user' | TChannels | TProducts]: `${K}Id` };
  /** `${channelType}:${role}` of each elevated role; empty means every product grant is home-scoped. */
  readonly elevatedRoles: ReadonlySet<string>;
  /** The organization role a membership in a channel below brings along; undefined only with no channel below. */
  readonly broughtAlongRole: DeclaredChannelRole<TRoleMap, TRoles, 'organization'> | undefined;

  constructor(roles: TRoles, entities: Map<string, EntityEntry>) {
    this.roles = roles;
    this.entities = new Map(entities);

    const channels: TChannels[] = [];
    const products: TProducts[] = [];
    const all: ('user' | TChannels | TProducts)[] = [];
    const elevatedRoles = new Set<string>();

    for (const [name, entry] of entities) {
      all.push(name as 'user' | TChannels | TProducts);

      if (entry.kind === 'channel') {
        channels.push(name as TChannels);
        for (const role of entry.elevated ?? []) elevatedRoles.add(`${name}:${role}`);
      } else if (entry.kind === 'product') {
        products.push(name as TProducts);
      }
    }
    this.elevatedRoles = Object.freeze(elevatedRoles);
    const organization = entities.get('organization');
    this.broughtAlongRole =
      organization?.kind === 'channel'
        ? (organization.broughtAlongRole as DeclaredChannelRole<TRoleMap, TRoles, 'organization'> | undefined)
        : undefined;

    this.channelTypes = Object.freeze(channels);
    this.productTypes = Object.freeze(products);
    this.allTypes = Object.freeze(all);
    // Mapped literal type from a runtime loop; a single assertion bridges the two.
    this.idColumnKeys = Object.freeze(Object.fromEntries(all.map((type) => [type, entityIdColumnKey(type)]))) as {
      readonly [K in 'user' | TChannels | TProducts]: `${K}Id`;
    };
    Object.freeze(this);
  }

  /** Undefined for a type the hierarchy does not declare. */
  readonly getKind = (entityType: string): EntityKind | undefined => this.entities.get(entityType)?.kind;

  readonly isChannel = (entityType: string | null | undefined): entityType is TChannels => {
    return !!entityType && this.getKind(entityType) === 'channel';
  };

  readonly isProduct = (entityType: string | null | undefined): entityType is TProducts => {
    return !!entityType && this.getKind(entityType) === 'product';
  };

  /** Empty for non-channel types. */
  readonly getRoles = <T extends string>(channelType: T): readonly DeclaredChannelRole<TRoleMap, TRoles, T>[] => {
    const entry = this.entities.get(channelType);
    return entry?.kind === 'channel' ? (entry.roles as readonly DeclaredChannelRole<TRoleMap, TRoles, T>[]) : [];
  };

  /**
   * Roles are declared most to least privileged: the last declared role is the one every inviter may assign.
   * @throws Error for a type that is not a channel.
   */
  readonly getLeastPrivilegedRole = <T extends string>(channelType: T): DeclaredChannelRole<TRoleMap, TRoles, T> => {
    const roles = this.getRoles(channelType);
    const role = roles[roles.length - 1];
    if (!role) throw new Error(`Entity type '${channelType}' is not a channel or declares no roles`);
    return role;
  };

  /**
   * The role a form preselects: the channel's `defaultRole`, else its least privileged role; only forms read it.
   * @throws Error for a type that is not a channel.
   */
  readonly getDefaultRole = <T extends string>(channelType: T): DeclaredChannelRole<TRoleMap, TRoles, T> => {
    const entry = this.entities.get(channelType);
    const declared = entry?.kind === 'channel' ? entry.defaultRole : undefined;
    return declared === undefined ? this.getLeastPrivilegedRole(channelType) : (declared as DeclaredChannelRole<TRoleMap, TRoles, T>);
  };

  /** The first declared role of a channel; see {@link getLeastPrivilegedRole} for the ordering rule. */
  readonly getMostPrivilegedRole = <T extends string>(channelType: T): DeclaredChannelRole<TRoleMap, TRoles, T> => {
    const role = this.getRoles(channelType)[0];
    if (!role) throw new Error(`Entity type '${channelType}' is not a channel or declares no roles`);
    return role;
  };

  /** Whether `role` ranks above `other` in declaration order; an undeclared role or null ranks last. */
  readonly outranks = (channelType: string, role: string, other: string | null): boolean => {
    const roles: readonly string[] = this.getRoles(channelType);
    const rank = (value: string | null) => (value !== null && roles.includes(value) ? roles.indexOf(value) : roles.length);
    return rank(role) < rank(other);
  };

  readonly canDraft = (entityType: string): boolean => {
    const entry = this.entities.get(entityType);
    return (entry?.kind === 'channel' || entry?.kind === 'product') && !!entry.drafts;
  };

  /** Roles invited at once while the channel is a draft; empty when it declares no `drafts`. */
  readonly getPrepareRoles = <T extends string>(channelType: T): readonly DeclaredChannelRole<TRoleMap, TRoles, T>[] => {
    const entry = this.entities.get(channelType);
    return entry?.kind === 'channel' ? ((entry.drafts?.prepareRoles ?? []) as readonly DeclaredChannelRole<TRoleMap, TRoles, T>[]) : [];
  };

  /** Always a channel; null for the organization and for user. */
  readonly getParent = (entityType: string): TChannels | null => {
    const entry = this.entities.get(entityType);
    return entry && entry.kind !== 'user' ? (entry.parent as TChannels | null) : null;
  };

  /** Most-specific first, the organization last. */
  readonly getOrderedAncestors = (entityType: string): readonly TChannels[] => {
    const cached = this.ancestorCache.get(entityType);
    if (cached) return cached as readonly TChannels[];

    const ancestors: TChannels[] = [];
    for (let current = this.getParent(entityType); current !== null; current = this.getParent(current)) ancestors.push(current);

    const frozen = Object.freeze(ancestors);
    this.ancestorCache.set(entityType, frozen);
    return frozen;
  };

  /** Ancestors a product may attach above, mapping to nullable id columns. */
  readonly getNullableAncestors = (entityType: string): readonly TChannels[] => {
    const entry = this.entities.get(entityType);
    if (entry?.kind !== 'product') return [];
    return (entry.nullableAncestors ?? []) as readonly TChannels[];
  };

  readonly hasAncestor = (entityType: string, ancestor: string): boolean => {
    return this.getOrderedAncestors(entityType).includes(ancestor as TChannels);
  };

  /** Direct children, in declaration order. */
  readonly getChildren = (channelType: string): readonly (TChannels | TProducts)[] => {
    const children: (TChannels | TProducts)[] = [];
    for (const [name, entry] of this.entities) {
      if (entry.kind !== 'user' && entry.parent === channelType) {
        children.push(name as TChannels | TProducts);
      }
    }
    return Object.freeze(children);
  };

  /** Breadth-first. */
  readonly getOrderedDescendants = (channelType: string): readonly (TChannels | TProducts)[] => {
    const cached = this.descendantsCache.get(channelType);
    if (cached) return cached;

    // The array iterator also visits the children pushed while it runs.
    const descendants = [...this.getChildren(channelType)];
    for (const current of descendants) {
      if (this.isChannel(current)) descendants.push(...this.getChildren(current));
    }

    const frozen = Object.freeze(descendants);
    this.descendantsCache.set(channelType, frozen);
    return frozen;
  };

  // The home and the path both read ancestor ids through `resolveNonNullAncestors`, which makes them agree.

  /** All non-null ancestors of a row, most-specific → root. */
  readonly resolveNonNullAncestors = (entityType: string, row: Record<string, unknown>): ResolvedAncestor<TChannels>[] => {
    const ancestors: ResolvedAncestor<TChannels>[] = [];
    for (const type of this.getOrderedAncestors(entityType)) {
      const idColumn = entityIdColumnKey(type);
      const id = row[idColumn];
      if (typeof id === 'string' && id) ancestors.push({ type, idColumn, id });
    }
    return ancestors;
  };

  readonly isAtOrInside = (entityType: string, row: Record<string, unknown>, channelId: string): boolean =>
    row.id === channelId || this.getOrderedAncestors(entityType).some((type) => row[entityIdColumnKey(type)] === channelId);

  /** The row's home channel id: its deepest non-null ancestor id, or null when every ancestor id is null. */
  readonly resolveHomeId = (entityType: string, row: Record<string, unknown>): string | null =>
    this.resolveNonNullAncestors(entityType, row)[0]?.id ?? null;

  /** Channels a row can be homed at: its ancestors from the parent up to the first non-nullable ancestor, inclusive. */
  readonly possibleHomeChannels = (entityType: string): TChannels[] => {
    const nullable = new Set(this.getNullableAncestors(entityType));
    const homes: TChannels[] = [];
    for (const ancestor of this.getOrderedAncestors(entityType)) {
      homes.push(ancestor);
      if (!nullable.has(ancestor)) break;
    }
    return homes;
  };

  /** Ancestor id columns for a new `entityType` row homed at `channel`; null when `channelType` is not its ancestor. */
  readonly ancestorIdsHomedAt = (entityType: string, channelType: string, channel: Record<string, unknown>): Record<string, string | null> | null => {
    const ancestors: readonly string[] = this.getOrderedAncestors(entityType);
    const depth = ancestors.indexOf(channelType);
    if (depth === -1) return null;

    const ids: Record<string, string | null> = {};
    for (const [i, type] of ancestors.entries()) {
      const key = entityIdColumnKey(type);
      const id = i === depth ? channel.id : channel[key];
      if (i < depth) ids[key] = null;
      else if (id === null || typeof id === 'string') ids[key] = id;
    }
    return ids;
  };

  /** A product row's path: its non-null ancestor ids, organization first; null without an organization id. */
  readonly computeProductPath = (entityType: string, row: Record<string, unknown>): string | null => {
    const ancestors = this.resolveNonNullAncestors(entityType, row);
    // A row without the organization id has no addressable subtree.
    if (ancestors.at(-1)?.type !== 'organization') return null;
    return ancestors
      .map(({ id }) => id)
      .reverse()
      .join('/');
  };

  /** A channel row's path: its non-null ancestor ids, organization first, then its own id. */
  readonly computeChannelPath = (entityType: string, row: Record<string, unknown>): string | null => {
    const id = row.id;
    if (typeof id !== 'string' || !id) return null;
    if (this.getOrderedAncestors(entityType).length === 0) return id;
    const ancestors = this.computeProductPath(entityType, row);
    return ancestors === null ? null : `${ancestors}/${id}`;
  };

  /** SQL twin of `computeChannelPath` for the generated path column; the path parity tests keep both identical. */
  readonly pathColumnSql = (entityType: string): string => {
    const [root, ...deeper] = [...this.getOrderedAncestors(entityType)].reverse();
    if (root === undefined) return `"id"::text`;

    const parts = [`"${entityIdColumnName(root)}"::text`];
    for (const ancestor of deeper) parts.push(`COALESCE('/' || "${entityIdColumnName(ancestor)}"::text, '')`);
    parts.push(`'/' || "id"::text`);
    return parts.join(' || ');
  };

  /**
   * The ancestors whose id columns make a row's home: the deepest alone where its column is never null, all otherwise.
   * An index on the home and a read that must find it build the same expression from this list.
   */
  readonly homeAncestors = (entityType: string): readonly TChannels[] => {
    const ancestors = this.getOrderedAncestors(entityType);
    const [deepest] = ancestors;
    return deepest !== undefined && !this.getNullableAncestors(entityType).includes(deepest) ? [deepest] : ancestors;
  };

  /** SQL twin of {@link resolveHomeId}, over `homeAncestors`. Null when the entity has no ancestors. */
  readonly homeIdSql = (entityType: string, alias: string): string | null => {
    const columns = this.homeAncestors(entityType).map((ancestor) => `${alias}.${entityIdColumnName(ancestor)}`);
    if (!columns.length) return null;
    return columns.length === 1 ? columns[0] : `COALESCE(${columns.join(', ')})`;
  };
}

/** Starts an app's hierarchy declaration over its role registry. */
export function createEntityHierarchy<R extends { all: readonly string[] }>(roles: R): EntityHierarchyBuilder<R, never, never> {
  return new EntityHierarchyBuilder(roles);
}
