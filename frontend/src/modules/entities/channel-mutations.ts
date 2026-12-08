import type { UseMutationOptions } from '@tanstack/react-query';
import type { MembershipBase } from 'sdk';
import { type ChannelEntityType, hierarchy } from 'shared';
import { ApiError } from '~/lib/api';
import { invalidateOnMembershipChange } from '~/modules/entities/channel-caches';
import { addMyMembershipCache, getApiIncludedMembership, upsertMyMembershipCache } from '~/modules/memberships/query-mutations';
import { cacheCreate, cacheUpdate } from '~/query/lists/cache-mutations';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

/** `rejectionReasons` maps a reason to the ids of the rows the batch create rejected. */
type CreateAnswer<TRow> = { results: TRow[]; rejectionReasons?: Record<string, string[]> };

type CreatedChannel = { id: string; included?: { membership?: MembershipBase } | null };

/** @public */
export function createdChannelOrThrow<TRow>({ results, rejectionReasons }: CreateAnswer<TRow>, entityType: ChannelEntityType): TRow {
  const [created] = results;
  if (created) return created;
  if (rejectionReasons?.slug_exists) throw new ApiError({ status: 409, type: 'slug_exists', entityType, severity: 'warn' });
  throw new ApiError({ status: 422, type: 'create_resource', entityType, severity: 'error' });
}

export function channelCreateOptions<TRow extends CreatedChannel, TVariables>(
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
    onSettled: () => invalidateIfLastMutation(keys.all, keys.list.base),
  };
}

/** A channel's update: the answer replaces the row in the lists and in its detail. Its `channel.updated` signal refetches the rest, in the writer's tab too. */
export function channelUpdateOptions<TRow extends { id: string }, TVariables>(
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<TRow>,
): UseMutationOptions<TRow, ApiError, TVariables> {
  const keys = createEntityKeys(entityType);

  return {
    mutationKey: keys.update,
    mutationFn: send,
    onSuccess: (updated, _variables, _onMutateResult, context) => {
      cacheUpdate(keys.list.base, [updated]);
      // Keeps beforeLoad from rewriting the URL with a stale slug
      context.client.setQueryData(keys.detail.byId(updated.id), updated);
    },
  };
}

/** @public */
export function channelJoinOptions<TVariables>(
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<MembershipBase>,
): UseMutationOptions<MembershipBase, ApiError, TVariables> {
  return {
    mutationKey: [entityType, 'join'],
    mutationFn: send,
    onSuccess: (membership, _variables, _onMutateResult, context) => {
      const { channelType, channelId, organizationId } = membership;
      upsertMyMembershipCache(membership);
      invalidateOnMembershipChange(channelType, channelId, organizationId);
      // Product lists of the channel read before the join hold none of its rows
      for (const type of hierarchy.getChildren(channelType)) {
        if (hierarchy.isProduct(type) && hasEntityQueryKeys(type)) {
          context.client.invalidateQueries({ queryKey: getEntityQueryKeys(type).list.home(organizationId, channelId) });
        }
      }
    },
  };
}
