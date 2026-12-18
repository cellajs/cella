// review:reviewed by:flipvanhaaren (2026-12-16, 0de6897a)

import type { DehydratedState, InfiniteData, QueryKey, UseInfiniteQueryOptions } from '@tanstack/react-query';
import type { ApiError } from '~/lib/api';
import type { EnrichedChannel } from '~/modules/entities/types';

/** Mutation variables of a generated `*Data` type. */
export type MutationData<T> = Omit<T, 'url'>;

/** A list page from the API, or a whole list fetched page by page; the whole list has no `nextPageToken`. */
export interface ListPage<TItem> {
  results: TItem[];
  totalSize: number;
  nextPageToken?: string;
}

/** A list request's params as its cache key holds them. */
export type ListFilters<TQuery> = Omit<TQuery, 'pageToken' | 'maxPageSize' | 'skip' | 'afterSeq' | 'untilSeq'>;

/** The previous page's `nextPageToken` in an infinite list, '' for the first page. */
export type PageParam = string;
export type PagedList<TItem, TPageParam = PageParam> = InfiniteData<ListPage<TItem>, TPageParam>;

export type ListData<TItem, TPageParam = PageParam> = ListPage<TItem> | PagedList<TItem, TPageParam>;

export interface QueryOrgContext {
  tenantId: string;
  organizationId: string;
}

/** Filters for a channel's list query; a list ignores the filters it does not take. */
export interface ChannelListParams {
  q?: string;
  /** Channels this user is a member of. */
  memberUserId?: string;
  /** Channels below this organization. */
  organizationId?: string;
  /** Archived channels too; a list leaves them out by default. */
  includeArchived?: true;
}

export type ChannelListQueryOptions = UseInfiniteQueryOptions<ListPage<EnrichedChannel>, ApiError, PagedList<EnrichedChannel>, QueryKey, PageParam>;

export type ChannelListQuery = (params: ChannelListParams) => ChannelListQueryOptions;

export type DehydratedQuery = DehydratedState['queries'][number];

/** A queued mutation as the persister stores it: `meta.variablesVersion` is the version of its variables. */
export type DehydratedMutation = DehydratedState['mutations'][number];
