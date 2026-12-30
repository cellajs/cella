// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import { type EntityType, hierarchy, type ProductEntityType } from 'shared';
import { isRecord } from 'shared/utils/as-record';

const keyHead = (key: unknown): string | undefined => (Array.isArray(key) && typeof key[0] === 'string' ? key[0] : undefined);

/** The product whose synced rows a key holds, which only its `list` and `detail` keys do. */
export function productTypeOf(key: unknown): ProductEntityType | undefined {
  const head = keyHead(key);
  return hierarchy.isProduct(head) && Array.isArray(key) && (key[1] === 'list' || key[1] === 'detail') ? head : undefined;
}

/** The default `TFiltered` fits both `createEntityKeys` and `createProductKeys`, whose filtered builders differ. */
export interface EntityKeys<TFiltered extends (...args: never[]) => QueryKey = (...args: never[]) => QueryKey> {
  all: [EntityType];
  list: {
    base: [EntityType, 'list'];
    /** Prefix of every list query of one org: scan and invalidate with it, never store data under it. */
    org: (organizationId: string) => [EntityType, 'list', string];
    filtered: TFiltered;
    /** One flat list per home channel; omit `homeChannelId` for rows homed in the organization. */
    home: (organizationId: string, homeChannelId?: string) => [EntityType, 'list', string, string];
    /** One flat list of every row of the organization the caller can read, whatever its home channel. */
    all: (organizationId: string) => [EntityType, 'list', string, string];
  };
  detail: { base: [EntityType, 'detail']; byId: (id: string) => [EntityType, 'detail', string] };
  create: [EntityType, 'create'];
  update: [EntityType, 'update'];
  delete: [EntityType, 'delete'];
}

/** The only object segment of a list key is its filter set. */
export const isFilterSegment = isRecord;

/** Stands in an `all` key where a `home` key holds its channel id. */
export const everyHome = '*';

/** Sync splices rows into `home` and `all` lists; a server-filtered list uses a filtered key and is invalidated. */
export const createEntityKeys = <TFilters extends object>(
  entityType: EntityType,
): EntityKeys<(filters: TFilters) => [EntityType, 'list', TFilters]> => ({
  all: [entityType],
  list: {
    base: [entityType, 'list'],
    org: (organizationId: string) => [entityType, 'list', organizationId],
    filtered: (filters: TFilters) => [entityType, 'list', filters],
    home: (organizationId: string, homeChannelId?: string) => [entityType, 'list', organizationId, homeChannelId ?? organizationId],
    all: (organizationId: string) => [entityType, 'list', organizationId, everyHome],
  },
  detail: { base: [entityType, 'detail'], byId: (id: string) => [entityType, 'detail', id] },
  create: [entityType, 'create'],
  update: [entityType, 'update'],
  delete: [entityType, 'delete'],
});

interface ProductKeys<TFilters> extends EntityKeys<(organizationId: string, filters: TFilters) => [ProductEntityType, 'list', string, TFilters]> {
  all: [ProductEntityType];
  publish: [ProductEntityType, 'publish'];
}

/** A product's filtered lists sit below `list.org`, where the organization's writes and invalidations reach them. */
export function createProductKeys<TFilters extends object>(productType: ProductEntityType): ProductKeys<TFilters> {
  const keys = createEntityKeys<TFilters>(productType);
  return {
    ...keys,
    all: [productType],
    list: { ...keys.list, filtered: (organizationId: string, filters: TFilters) => [productType, 'list', organizationId, filters] },
    publish: [productType, 'publish'],
  };
}
