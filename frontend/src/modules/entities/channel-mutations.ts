// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { MembershipBase } from 'sdk';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { ApiError } from '~/lib/api';
import { invalidateOnMembershipChange } from '~/modules/entities/channel-caches';
import { addMyMembershipCache, upsertMyMembershipCache } from '~/modules/memberships/query-mutations';
import { cacheUpdate, writeListChanges } from '~/query/lists/cache-mutations';
import { createEntityKeys, isFilterSegment } from '~/query/lists/create-query-keys';
import { getEntityQueryKeys, hasEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { forEachListQuery } from '~/query/lists/list-data';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

/** `rejectionReasons` maps a reason to the ids of the rows the batch create rejected. */
interface CreateResponse<TRow> {
  results: TRow[];
  rejectionReasons?: Record<string, string[]>;
}

interface CreatedChannel {
  id: string;
  included?: { membership?: MembershipBase } | null;
}

/** @public */
export function createdChannelOrThrow<TRow>({ results, rejectionReasons }: CreateResponse<TRow>, entityType: ChannelEntityType): TRow {
  const [created] = results;
  if (created) return created;
  if (rejectionReasons?.slug_exists) throw new ApiError({ status: 409, type: 'slug_exists', entityType, severity: 'warn' });
  throw new ApiError({ status: 422, type: 'create_resource', entityType, severity: 'error' });
}

const channelIdColumns = hierarchy.channelTypes.map((type) => appConfig.entityIdColumnKeys[type]);

const isSet = (value: unknown) => value !== undefined && value !== null && value !== '';

/**
 * Whether a cached channel list with these filters shows a channel its user just created.
 * A list of another channel, another member or another role does not, and a list that searches waits for its refetch.
 */
function listTakesCreatedChannel(filters: Record<string, unknown>, row: Record<string, unknown>, membership: MembershipBase | undefined): boolean {
  if (isSet(filters.q)) return false;
  if (isSet(filters.memberUserId) && filters.memberUserId !== membership?.userId) return false;
  if (isSet(filters.role) && filters.role !== membership?.role) return false;
  return channelIdColumns.every((column) => !isSet(filters[column]) || filters[column] === row[column]);
}

export function channelCreateOptions<TRow extends CreatedChannel, TVariables>(
  entityType: ChannelEntityType,
  send: (variables: TVariables) => Promise<CreateResponse<TRow>>,
): UseMutationOptions<TRow, ApiError, TVariables> {
  const keys = createEntityKeys(entityType);

  return {
    mutationKey: keys.create,
    // The create form shows a taken handle on its field.
    meta: { suppressGlobalErrorToast: (error) => error.type === 'slug_exists' },
    mutationFn: async (variables) => createdChannelOrThrow(await send(variables), entityType),
    onSuccess: (created) => {
      // The membership only primes `meKeys.memberships`: cached rows carry none.
      const { membership, ...included }: NonNullable<CreatedChannel['included']> = created.included ?? {};
      if (membership) addMyMembershipCache(membership);
      const row = { ...created, included };
      forEachListQuery(keys.list.base, (queryKey) => {
        const filters = queryKey.find(isFilterSegment) ?? {};
        if (listTakesCreatedChannel(filters, asRecord(row), membership)) writeListChanges(queryKey, { remove: [], update: [], create: [row] });
      });
    },
    onSettled: () => invalidateIfLastMutation(keys.all, keys.list.base),
  };
}

/** The `channel.updated` signal refetches the row's other caches, in the writer's browser tab too. */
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
          const { list } = getEntityQueryKeys(type);
          for (const queryKey of [list.home(organizationId, channelId), list.all(organizationId)])
            void context.client.invalidateQueries({ queryKey });
        }
      }
    },
  };
}
