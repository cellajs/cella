import type { QueryClient, UseMutationOptions } from '@tanstack/react-query';
import type { MembershipBase } from 'sdk';
import { type ChannelEntityType, hierarchy } from 'shared';
import { ApiError } from '~/lib/api';
import { addMyMembershipCache, getApiIncludedMembership, upsertMyMembershipCache } from '~/modules/memberships/query-mutations';
import { cacheCreate, cacheUpdate } from '~/query/basic/cache-mutations';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { invalidateIfLastMutation, invalidateOnMembershipChange } from '~/query/basic/invalidation-helpers';

/** A batch create's answer: the rows it created, and per reason the ids of the rows it rejected. */
type CreateAnswer<TRow> = { results: TRow[]; rejectionReasons?: Record<string, string[]> };

type CreatedChannel = { id: string; included?: { membership?: MembershipBase } | null };

/** @public The row a create of one channel answered with; throws a 409 `slug_exists` warning for a rejected slug, else a 422 `create_resource`. */
export function createdChannelOrThrow<TRow>({ results, rejectionReasons }: CreateAnswer<TRow>, entityType: ChannelEntityType): TRow {
  const [created] = results;
  if (created) return created;
  if (rejectionReasons?.slug_exists) throw new ApiError({ status: 409, type: 'slug_exists', entityType, severity: 'warn' });
  throw new ApiError({ status: 422, type: 'create_resource', entityType, severity: 'error' });
}

/** One channel's create: the creator's membership and the row enter the cache, and the lists read again after the last create. */
export function channelCreateOptions<TRow extends CreatedChannel, TVariables>(
  queryClient: QueryClient,
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<CreateAnswer<TRow>>,
): UseMutationOptions<TRow, ApiError, TVariables> {
  const keys = createEntityKeys(entityType);

  return {
    mutationKey: keys.create,
    // The create form shows a taken handle on its field.
    meta: { suppressGlobalErrorToast: (error) => error.type === 'slug_exists' },
    mutationFn: async (variables) => createdChannelOrThrow(await send(variables), entityType),
    onSuccess: (created) => {
      const membership = getApiIncludedMembership(created);
      if (membership) addMyMembershipCache(membership);
      cacheCreate(keys.list.base, [created]);
    },
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, keys.list.base),
  };
}

/** A channel's update: the answer replaces the row in the lists and in its detail. */
export function channelUpdateOptions<TRow extends { id: string }, TVariables>(
  queryClient: QueryClient,
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<TRow>,
): UseMutationOptions<TRow, ApiError, TVariables> {
  const keys = createEntityKeys(entityType);

  return {
    mutationKey: keys.update,
    mutationFn: send,
    onSuccess: (updated) => {
      cacheUpdate(keys.list.base, [updated]);
      // Directly update detail cache so beforeLoad doesn't use stale slug for URL rewrite
      queryClient.setQueryData(keys.detail.byId(updated.id), updated);
    },
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, keys.list.base),
  };
}

/** @public A join by the viewer's own hand: the membership enters the cache at once, and the channel's detail, its lists and its product lists read again. */
export function channelJoinOptions<TVariables>(
  queryClient: QueryClient,
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<MembershipBase>,
): UseMutationOptions<MembershipBase, ApiError, TVariables> {
  return {
    mutationKey: [entityType, 'join'],
    mutationFn: send,
    onSuccess: (membership) => {
      const { channelType, channelId, organizationId } = membership;
      upsertMyMembershipCache(membership);
      invalidateOnMembershipChange(queryClient, channelType, channelId, organizationId);
      // A list of the channel's products read before the join holds none of their rows
      for (const type of hierarchy.getChildren(channelType)) {
        if (hierarchy.isProduct(type) && hasEntityQueryKeys(type)) {
          queryClient.invalidateQueries({ queryKey: getEntityQueryKeys(type).list.home(organizationId, channelId) });
        }
      }
    },
  };
}
