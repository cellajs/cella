import type { InfiniteData, QueryKey, UseInfiniteQueryOptions } from '@tanstack/react-query';
import type { ChannelEntityType, EntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import type { EnrichedChannel } from '~/modules/entities/types';

/** Mutation variables of a generated `*Data` type. */
export type MutationData<T> = Omit<T, 'url'>;

/** A list page from the API, or a whole list read page by page; the whole list has no `nextPageToken`. */
export type QueryData<TItem> = { results: TItem[]; totalSize: number; nextPageToken?: string };

/** A list request's params as its cache key holds them. */
export type ListFilters<TQuery> = Omit<TQuery, 'pageToken' | 'maxPageSize' | 'skip' | 'afterSeq' | 'untilSeq'>;

/** The previous page's `nextPageToken` in an infinite list, '' for the first page. */
export type PageParam = string;
export type InfiniteQueryData<TItem, TPageParam = PageParam> = InfiniteData<QueryData<TItem>, TPageParam>;

export type BaseQueryItem<TItem, TPageParam = PageParam> = QueryData<TItem> | InfiniteQueryData<TItem, TPageParam>;
export type BaseQueryResponse<TItem, TPageParam = PageParam> = [QueryKey, BaseQueryItem<TItem, TPageParam> | undefined];

export type QueryOrgContext = { tenantId: string; organizationId: string };

export type QueryOptionsWithKey = { queryKey: readonly unknown[] };

/** Filters for a channel's list query; a list ignores the filters it does not take. */
export interface ChannelListParams {
  q?: string;
  /** Channels this user is a member of. */
  memberUserId?: string;
  /** Channels below this organization. */
  organizationId?: string;
}

export type ChannelListQueryOptions = UseInfiniteQueryOptions<
  QueryData<EnrichedChannel>,
  ApiError,
  InfiniteQueryData<EnrichedChannel>,
  QueryKey,
  PageParam
>;

export type ChannelListQuery = (params: ChannelListParams) => ChannelListQueryOptions;
export type ChannelListQueryMap = Partial<Record<ChannelEntityType, ChannelListQuery>>;

/** Options of a standard or an infinite query. */
export type EntitySyncQueryOptions = QueryOptionsWithKey & { getNextPageParam?: unknown };

export interface BuildEntitySyncQueriesParams {
  targetEntityId: string;
  targetEntityType: EntityType;
  tenantId: string;
  currentOrganizationId: string;
}
