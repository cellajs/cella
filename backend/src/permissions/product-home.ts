// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { t } from 'i18next';
import {
  hierarchy as appHierarchy,
  type ChannelEntityType,
  checkAccess,
  type EntityHierarchy,
  type EntityIdColumns,
  type EntityType,
  entityIdColumnKey,
  type HomeChannelType,
  type NullableAncestorType,
  type ProductEntityType,
  type RowToCheck,
  resolveHierarchy,
  rowToCheck,
} from 'shared';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { accessFrom, withoutScopes } from '#/permissions/access';
import { requireCanCreate } from '#/permissions/can-create';
import { resolveChannelInTenant } from '#/permissions/get-valid-channel';
import { validUuidSchema } from '#/schemas';
import type { EntityModel } from '#/tables';

/** The ancestor id columns below the organization a product row takes from its home, typed like its table columns. */
export type ResolvedHome<T extends ProductEntityType> = EntityIdColumns<Exclude<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, string> &
  EntityIdColumns<Extract<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, string | null>;

/** The channel a row of product `T` lives in. */
export interface HomeChannel<T extends ProductEntityType> {
  type: HomeChannelType<T> & ChannelEntityType;
  entity: EntityModel<HomeChannelType<T> & ChannelEntityType>;
}

/** A home rule a create-body item breaks, with its path relative to the item. */
export interface HomeIssue {
  path: (string | number)[];
  /** The error type a client branches on, in the schema issue's `params: { type }` and in the thrown error. */
  type: 'ambiguous_home' | 'home_required';
  message: string;
}

/** The hierarchy a home is read from: the app's when left out. */
interface HomeHierarchy {
  hierarchy?: EntityHierarchy;
}

/** The channel types below the organization a row may live in, deepest first. */
const homeLevels = (entityType: string, hierarchy: EntityHierarchy) => {
  const homes = resolveHierarchy(hierarchy).hierarchy.possibleHomeChannels(entityType);
  return { levels: homes.filter((type) => type !== 'organization'), organizationIsHome: homes.includes('organization') };
};

const hasId = (item: Record<string, unknown>, channelType: string) => {
  const id = item[entityIdColumnKey(channelType)];
  return typeof id === 'string' && id !== '';
};

/** A create item's home fields, keyed like the row's id columns: optional for a nullable ancestor, as a row may live above it. */
type HomeFields<T extends ProductEntityType> = EntityIdColumns<
  Extract<HomeChannelType<T>, NullableAncestorType<T>> & EntityType,
  z.ZodOptional<typeof validUuidSchema>
> &
  EntityIdColumns<Exclude<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, z.ZodType<string | undefined>>;

/** Create-body home fields, one per home below the organization; `validateHomeIds` refuses two ids. */
export const homeFieldsSchema = <T extends ProductEntityType>(entityType: T, { hierarchy = appHierarchy }: HomeHierarchy = {}) => {
  const { levels, organizationIsHome } = homeLevels(entityType, hierarchy);
  const onlyHome = levels.length === 1 && !organizationIsHome;
  // Cast: the keys are built per hierarchy level at runtime, which the mapped type cannot follow.
  return Object.fromEntries(
    levels.map((type) => [entityIdColumnKey(type), onlyHome ? validUuidSchema : validUuidSchema.optional()]),
  ) as HomeFields<T>;
};

/** Checks a create-body item for one home id at most, and at least one where the row needs a channel. */
export const validateHomeIds = (
  entityType: ProductEntityType,
  item: Record<string, unknown>,
  { hierarchy = appHierarchy }: HomeHierarchy = {},
): HomeIssue | null => {
  const { levels, organizationIsHome } = homeLevels(entityType, hierarchy);
  const provided = levels.filter((type) => hasId(item, type));

  if (provided.length > 1) {
    return { path: [entityIdColumnKey(provided[0])], type: 'ambiguous_home', message: t('error:ambiguous_home.text') };
  }
  if (provided.length === 0 && levels.length > 0 && !organizationIsHome) {
    return { path: [entityIdColumnKey(levels[0])], type: 'home_required', message: t('error:home_required.text') };
  }
  return null;
};

/** A create body's `superRefine`: one home id per item, where the hierarchy gives `entityType` a channel to live in. */
export const refineHomeIds = (entityType: ProductEntityType) => (items: Record<string, unknown>[], ctx: z.RefinementCtx) => {
  items.forEach((item, index) => {
    const issue = validateHomeIds(entityType, item);
    if (issue) ctx.addIssue({ code: 'custom', path: [index, ...issue.path], message: issue.message, params: { type: issue.type } });
  });
};

/** A row being created or moved, as its write holds it except for the ancestor columns below the organization. */
export type RowWithHome = { id: string; organizationId: string; createdBy?: string | null } & Record<string, unknown>;

interface ResolveRowHomeOpts extends HomeHierarchy {
  /** For a bound row, its host row as the calling code loaded it: the create check decides through the host. */
  host?: RowToCheck | null;
  /** Looks the home up; by default a home the actor cannot read answers the same 404 as a missing one. */
  readHome?: (ctx: OrgContext, id: string, type: ChannelEntityType) => Promise<EntityModel<ChannelEntityType>>;
}

/** Reads the home without access scopes: the create check that follows applies them to the product type. */
const resolveReadableHome = async (ctx: OrgContext, id: string, type: ChannelEntityType) => {
  const entity = await resolveChannelInTenant(ctx, id, type);
  const { allowed } = checkAccess(withoutScopes(accessFrom(ctx)), 'read', rowToCheck(type, entity));
  if (!allowed) throw new AppError(404, 'not_found', 'warn', { entityType: type });
  return entity;
};

/**
 * Places a created or moved `row` in the home `input` names, and checks the caller may create it there.
 * Ancestor ids above the home come from the home's row, never from the client.
 * @returns The ancestor columns to write on the row, and its home: null for a row that lives in the organization.
 * @throws AppError 400 `ambiguous_home` or `home_required` for an input `validateHomeIds` refuses.
 * @throws AppError 404 `not_found` alike for a home missing from the request's tenant and one the caller cannot read.
 * @throws AppError 403 when the caller reads the home and may not create the row there.
 */
export const resolveRowHome = async <T extends ProductEntityType>(
  ctx: OrgContext,
  entityType: T,
  input: Record<string, unknown>,
  row: RowWithHome,
  { hierarchy = appHierarchy, host, readHome = resolveReadableHome }: ResolveRowHomeOpts = {},
): Promise<{ columns: ResolvedHome<T>; home: HomeChannel<T> | null }> => {
  const issue = validateHomeIds(entityType, input, { hierarchy });
  if (issue) throw new AppError(400, issue.type, 'warn', { entityType, meta: { field: String(issue.path[0]) } });

  const ancestors = hierarchy.getOrderedAncestors(entityType).filter((type) => type !== 'organization');
  const stamped: Record<string, string | null> = Object.fromEntries(ancestors.map((type) => [entityIdColumnKey(type), null]));

  const homeType = homeLevels(entityType, hierarchy).levels.find((type) => hasId(input, type));
  const home = homeType ? { type: homeType, entity: await readHome(ctx, input[entityIdColumnKey(homeType)] as string, homeType) } : null;
  if (home) {
    const homeRow: Record<string, unknown> = home.entity;
    stamped[entityIdColumnKey(home.type)] = home.entity.id;
    for (const ancestor of hierarchy.getOrderedAncestors(home.type)) {
      if (ancestor === 'organization') break;
      const id = homeRow[entityIdColumnKey(ancestor)];
      stamped[entityIdColumnKey(ancestor)] = typeof id === 'string' ? id : null;
    }
  }

  requireCanCreate(ctx, rowToCheck(entityType, { ...row, ...stamped }), host);
  // Casts: the columns and the home are built per hierarchy level at runtime, which the mapped types cannot follow.
  return { columns: stamped as ResolvedHome<T>, home: home as HomeChannel<T> | null };
};
