import type { z } from '@hono/zod-openapi';
import { t } from 'i18next';
import {
  hierarchy as appHierarchy,
  buildSubjectFromEntity,
  type ChannelEntityType,
  checkAccess,
  type EntityHierarchy,
  type EntityIdColumns,
  type EntityType,
  entityIdColumnKey,
  type HierarchyOverrides,
  type HomeChannelType,
  type NullableAncestorType,
  type ProductEntityType,
  resolveHierarchy,
  type SubjectForPermission,
} from 'shared';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { accessFrom, withoutScopes } from '#/permissions/access';
import { canCreateEntity } from '#/permissions/can-create';
import { resolveChannelInTenant } from '#/permissions/get-valid-channel';
import { validUuidSchema } from '#/schemas';
import type { EntityModel } from '#/tables';

/**
 * What a product row takes from its home: the ancestor id columns below the organization, typed like its table
 * columns (a strict ancestor is `string`, a nullable one `string | null`, none for a product that lives in the
 * organization).
 */
export type ResolvedPlacement<T extends ProductEntityType> = EntityIdColumns<
  Exclude<HomeChannelType<T>, NullableAncestorType<T>> & EntityType,
  string
> &
  EntityIdColumns<Extract<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, string | null>;

/** The channel a product row lives in. */
export interface PlacementHome {
  type: ChannelEntityType;
  entity: EntityModel<ChannelEntityType>;
}

/** Where in a create-body item a placement rule is broken, relative to the item, and which rule. */
export interface PlacementIssue {
  path: (string | number)[];
  /** The error type a client branches on: `params: { type }` of the schema issue, the type of the thrown error. */
  type: 'ambiguous_placement' | 'home_required';
  message: string;
}

/** The channel types below the organization a row may live in, deepest first, and whether it may live in the organization itself. */
const homeLevels = (entityType: string, hierarchy: EntityHierarchy) => {
  const homes = resolveHierarchy({ hierarchy }).hierarchy.possibleHomeChannels(entityType);
  return { levels: homes.filter((type) => type !== 'organization'), organizationIsHome: homes.includes('organization') };
};

const hasId = (item: Record<string, unknown>, channelType: string) => {
  const id = item[entityIdColumnKey(channelType)];
  return typeof id === 'string' && id !== '';
};

/**
 * Create-body placement fields of a product, to spread into its create-item schema. A client names the channel a
 * row lives in by one id, its home, and the chain above that channel is read off the channel's own row. So there is
 * one field per channel type the hierarchy lets the product live in: required where that is the only place, optional
 * otherwise, with {@link validatePlacement} holding an item to one id. None for a product that lives in the
 * organization.
 */
export const placementFieldsSchema = (entityType: ProductEntityType, { hierarchy = appHierarchy }: HierarchyOverrides = {}) => {
  const { levels, organizationIsHome } = homeLevels(entityType, hierarchy);
  const onlyHome = levels.length === 1 && !organizationIsHome;
  return Object.fromEntries(levels.map((type) => [entityIdColumnKey(type), onlyHome ? validUuidSchema : validUuidSchema.optional()])) as Record<
    string,
    z.ZodType<string | undefined>
  >;
};

/**
 * Checks one create-body item: one home id at most, and one at least where the row cannot live in the organization
 * or the product asks for a channel (`requireChannel`). Call it per item from the create-many schema's `superRefine`
 * and report the issue under the item's index.
 */
export const validatePlacement = (
  entityType: ProductEntityType,
  item: Record<string, unknown>,
  { hierarchy = appHierarchy, requireChannel = false }: HierarchyOverrides & { requireChannel?: boolean } = {},
): PlacementIssue | null => {
  const { levels, organizationIsHome } = homeLevels(entityType, hierarchy);
  const provided = levels.filter((type) => hasId(item, type));

  if (provided.length > 1) {
    return { path: [entityIdColumnKey(provided[0])], type: 'ambiguous_placement', message: t('error:ambiguous_placement.text') };
  }
  if (provided.length === 0 && levels.length > 0 && (requireChannel || !organizationIsHome)) {
    return { path: [entityIdColumnKey(levels[0])], type: 'home_required', message: t('error:home_required.text') };
  }
  return null;
};

/** A row being placed, as its insert or its move writes it but for the ancestor columns below the organization. */
export type PlacedRow = { id: string; organizationId: string; createdBy?: string | null } & Record<string, unknown>;

interface ResolvePlacementOptions extends HierarchyOverrides {
  /** Refuses a row without a home id where the hierarchy would let it live in the organization. */
  requireChannel?: boolean;
  /** For a bound row, the host row it names as the caller loaded it (`findBoundHosts`): the create check decides through it. */
  host?: SubjectForPermission | null;
  /**
   * Looks the home channel up, the organization included. The default reads it as the caller's actor: a home the actor
   * cannot read answers the 404 of one that does not exist.
   */
  resolveHome?: (ctx: OrgContext, id: string, type: ChannelEntityType) => Promise<EntityModel<ChannelEntityType>>;
}

/**
 * The home as the actor's grants read it, without the access scopes of an API key or access token: the writer names the
 * home, and the create check that follows holds the mask for the product type.
 */
const resolveReadableHome = async (ctx: OrgContext, id: string, type: ChannelEntityType) => {
  const entity = await resolveChannelInTenant(ctx, id, type);
  const { allowed } = checkAccess(withoutScopes(accessFrom(ctx)), 'read', buildSubjectFromEntity(type, entity));
  if (!allowed) throw new AppError(404, 'not_found', 'warn', { entityType: type });
  return entity;
};

/**
 * Places `row`, a product row being created or moved, in the home the id of `input` names, and decides the create of
 * the row there: a create and a move take this one decision. The row takes the home's id and that channel row's own
 * ancestor ids. Nothing above the home comes from the client. Every other ancestor column below the organization is
 * null, and without an id the row lives in the organization (`home` is null) where the hierarchy allows it.
 * @returns The ancestor columns to write on the row, and its home.
 * @throws AppError 400 `ambiguous_placement` or `home_required` for an input {@link validatePlacement} refuses, so the
 * columns hold what their type says without the schema check; 404 `not_found` for a home that does not exist in the request's
 * tenant or that the caller cannot read, alike; 403 when the caller reads the home and may not create the row there
 * ({@link canCreateEntity}).
 */
export const resolvePlacement = async <T extends ProductEntityType>(
  ctx: OrgContext,
  entityType: T,
  input: Record<string, unknown>,
  row: PlacedRow,
  { hierarchy = appHierarchy, requireChannel, host, resolveHome = resolveReadableHome }: ResolvePlacementOptions = {},
): Promise<{ columns: ResolvedPlacement<T>; home: PlacementHome | null }> => {
  const issue = validatePlacement(entityType, input, { hierarchy, requireChannel });
  if (issue) throw new AppError(400, issue.type, 'warn', { entityType, meta: { field: String(issue.path[0]) } });

  const ancestors = hierarchy.getOrderedAncestors(entityType).filter((type) => type !== 'organization');
  const stamped: Record<string, string | null> = Object.fromEntries(ancestors.map((type) => [entityIdColumnKey(type), null]));

  const homeType = homeLevels(entityType, hierarchy).levels.find((type) => hasId(input, type));
  const home = homeType ? { type: homeType, entity: await resolveHome(ctx, input[entityIdColumnKey(homeType)] as string, homeType) } : null;
  if (home) {
    const homeRow: Record<string, unknown> = home.entity;
    stamped[entityIdColumnKey(home.type)] = home.entity.id;
    for (const ancestor of hierarchy.getOrderedAncestors(home.type)) {
      if (ancestor === 'organization') break;
      const id = homeRow[entityIdColumnKey(ancestor)];
      stamped[entityIdColumnKey(ancestor)] = typeof id === 'string' ? id : null;
    }
  }

  canCreateEntity(ctx, buildSubjectFromEntity(entityType, { ...row, ...stamped }), host);
  // Cast: the columns are built per hierarchy level at runtime, which the mapped type cannot follow.
  return { columns: stamped as ResolvedPlacement<T>, home };
};
