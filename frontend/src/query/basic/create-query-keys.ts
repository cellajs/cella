import type { QueryKey } from '@tanstack/react-query';
import type { EntityType } from 'shared';

type StandardEntityKeys<TFilters extends object> = {
  all: [EntityType];
  list: {
    base: [EntityType, 'list'];
    /** Prefix of every list query of one org: scan and invalidate with it, never store data under it. */
    org: (organizationId: string) => [EntityType, 'list', string];
    filtered: (filters: TFilters) => [EntityType, 'list', TFilters];
    /** One flat list per home channel; omit `homeChannelId` for rows homed in the organization. */
    home: (organizationId: string, homeChannelId?: string) => [EntityType, 'list', string, string];
  };
  detail: { base: [EntityType, 'detail']; byId: (id: string) => [EntityType, 'detail', string] };
  create: [EntityType, 'create'];
  update: [EntityType, 'update'];
  delete: [EntityType, 'delete'];
};

export interface ProductKeys {
  all: readonly [EntityType];
  list: { org: (organizationId: string) => QueryKey };
  detail: { base: QueryKey; byId: (id: string) => QueryKey };
  create: QueryKey;
  update: QueryKey;
}

/** True when a view may read the live home list; unusable for a feed whose default answer applies a server filter. */
export const isDefaultListView = (filters: Record<string, unknown>, defaults: Record<string, unknown>): boolean =>
  Object.entries(filters).every(([key, value]) => value === undefined || value === '' || value === defaults[key]);

/** The only object segment of a list key is its filter set. */
export const isFilterSegment = (segment: unknown): segment is Record<string, unknown> => typeof segment === 'object' && segment !== null;

/** Sync splices rows into home lists; a cross-home or server-filtered list uses a filtered key and is invalidated. */
export const createEntityKeys = <TFilters extends object>(entityType: EntityType): StandardEntityKeys<TFilters> => ({
  all: [entityType],
  list: {
    base: [entityType, 'list'],
    org: (organizationId: string) => [entityType, 'list', organizationId],
    filtered: (filters: TFilters) => [entityType, 'list', filters],
    home: (organizationId: string, homeChannelId?: string) => [entityType, 'list', organizationId, homeChannelId ?? organizationId],
  },
  detail: { base: [entityType, 'detail'], byId: (id: string) => [entityType, 'detail', id] },
  create: [entityType, 'create'],
  update: [entityType, 'update'],
  delete: [entityType, 'delete'],
});
