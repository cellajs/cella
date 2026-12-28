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
  resolveHierarchy,
  rowToCheck,
} from 'shared';
import { AppError } from '#/core/app-error';
import type { OrgContext } from '#/core/context';
import { accessFrom, withoutScopes } from '#/permissions/access';
import { requireCanCreate } from '#/permissions/can-create';
import { resolveChannelInOrganization } from '#/permissions/get-valid-channel';
import { validUuidSchema } from '#/schemas';
import type { EntityModel } from '#/tables';

/** Ancestor id columns below the organization derived from a product row's home channel. */
export type ResolvedHome<T extends ProductEntityType> = EntityIdColumns<Exclude<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, string> &
  EntityIdColumns<Extract<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, string | null>;

/** Home channel for a product row of type `T`. */
export interface HomeChannel<T extends ProductEntityType> {
  type: HomeChannelType<T> & ChannelEntityType;
  entity: EntityModel<HomeChannelType<T> & ChannelEntityType>;
}

/** Validation issue for a create item's home channel fields. */
export interface HomeIssue {
  path: (string | number)[];
  /** Error code exposed in schema issue `params.type` and thrown errors. */
  type: 'ambiguous_home' | 'home_required';
  message: string;
}

interface HomeHierarchy {
  hierarchy?: EntityHierarchy;
}

/** Possible home channel types below the organization, deepest first. */
const homeLevels = (entityType: string, hierarchy: EntityHierarchy) => {
  const homes = resolveHierarchy(hierarchy).hierarchy.possibleHomeChannels(entityType);
  return { levels: homes.filter((type) => type !== 'organization'), organizationIsHome: homes.includes('organization') };
};

const hasId = (item: Record<string, unknown>, channelType: string) => {
  const id = item[entityIdColumnKey(channelType)];
  return typeof id === 'string' && id !== '';
};

/** Create-item home id fields; optional when the ancestor is nullable. */
type HomeFields<T extends ProductEntityType> = EntityIdColumns<
  Extract<HomeChannelType<T>, NullableAncestorType<T>> & EntityType,
  z.ZodOptional<typeof validUuidSchema>
> &
  EntityIdColumns<Exclude<HomeChannelType<T>, NullableAncestorType<T>> & EntityType, z.ZodType<string | undefined>>;

/** Create-body home id fields below the organization; `validateHomeIds` rejects multiple ids. */
export const homeFieldsSchema = <T extends ProductEntityType>(entityType: T, { hierarchy = appHierarchy }: HomeHierarchy = {}) => {
  const { levels, organizationIsHome } = homeLevels(entityType, hierarchy);
  const onlyHome = levels.length === 1 && !organizationIsHome;
  // Cast: keys are built dynamically per hierarchy level.
  return Object.fromEntries(
    levels.map((type) => [entityIdColumnKey(type), onlyHome ? validUuidSchema : validUuidSchema.optional()]),
  ) as HomeFields<T>;
};

/** Validates that a create item specifies at most one home id, and at least one when a channel is required. */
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

/** Zod `superRefine` validating each create item's home channel ids. */
export const refineHomeIds = (entityType: ProductEntityType) => (items: Record<string, unknown>[], ctx: z.RefinementCtx) => {
  items.forEach((item, index) => {
    const issue = validateHomeIds(entityType, item);
    if (issue) ctx.addIssue({ code: 'custom', path: [index, ...issue.path], message: issue.message, params: { type: issue.type } });
  });
};

/** Product row input for create or move before ancestor columns are populated. */
export type RowWithHome = { id: string; organizationId: string; createdBy?: string | null } & Record<string, unknown>;

interface ResolveRowHomeOpts extends HomeHierarchy {
  /** Home lookup override; defaults to returning 404 for both missing and unreadable homes. */
  readHome?: (ctx: OrgContext, id: string, type: ChannelEntityType) => Promise<EntityModel<ChannelEntityType>>;
}

/** Resolves the home channel without access scopes; the subsequent create check enforces scopes on the product. */
const resolveReadableHome = async (ctx: OrgContext, id: string, type: ChannelEntityType) => {
  const entity = await resolveChannelInOrganization(ctx, id, type);
  const { allowed } = checkAccess(withoutScopes(accessFrom(ctx)), 'read', rowToCheck(type, entity));
  if (!allowed) throw new AppError(404, 'not_found', 'warn', { entityType: type });
  return entity;
};

/**
 * Resolves the target home specified in `input`, populates ancestor ids from the home row, and enforces create permission.
 * @returns Ancestor id columns to write and the resolved home channel (null when directly under the organization).
 * @throws AppError 400 (`ambiguous_home`, `home_required`), 404 (missing or unreadable home), or 403 (create denied).
 */
export const resolveRowHome = async <T extends ProductEntityType>(
  ctx: OrgContext,
  entityType: T,
  input: Record<string, unknown>,
  row: RowWithHome,
  { hierarchy = appHierarchy, readHome = resolveReadableHome }: ResolveRowHomeOpts = {},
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

  requireCanCreate(ctx, rowToCheck(entityType, { ...row, ...stamped }));
  // Casts: columns and home are built dynamically per hierarchy level.
  return { columns: stamped as ResolvedHome<T>, home: home as HomeChannel<T> | null };
};
