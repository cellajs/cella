// review:unreviewed

import { infiniteQueryOptions, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  batchDeleteUsers,
  countSystemInvitations,
  getUser,
  type ListUsersData,
  listUsers,
  type UpdateMeData,
  type UpdateUserData,
  type User,
  updateUser,
} from 'sdk';
import { appConfig } from 'shared';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up';
import { toastDeleteResult, toaster } from '~/modules/common/toaster/toaster';
import { useUpdateSelfMutation } from '~/modules/me/query';
import { type accountSets, usersSearchDefaults } from '~/modules/user/search-params-schemas';
import type { BaseUser } from '~/modules/user/types';
import { useUserStore } from '~/modules/user/user-store';
import { cacheRemove, cacheUpdate, removeDetailQueriesById } from '~/query/lists/cache-mutations';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { tokenPaging } from '~/query/lists/infinite-query-options';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { ListFilters, MutationData } from '~/query/types';
import { type BatchRefusals, deleteInBatches } from '~/query/writes/delete-in-batches';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

type UserFilters = ListFilters<NonNullable<ListUsersData['query']>>;
/** Route params: `accounts` replaces `includeAnonymous`, which the request derives from it. */
interface UsersListParams extends Omit<UserFilters, 'includeAnonymous'> {
  accounts?: (typeof accountSets)[number][];
  limit?: number;
}

const keys = { ...createEntityKeys<UserFilters>('user'), pendingSystemInvites: ['user', 'pendingSystemInvites'] as const };

export const userQueryKeys = keys;

export const userQueryOptions = (id: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    // include=mfa: the profile header shows the MFA setting whenever the API returns it.
    queryFn: ({ signal }) => getUser({ path: { userId: id }, query: { include: 'mfa' }, signal }),
    placeholderData: () => findInCache<User>('user', id),
    meta: inPlaceErrorMeta(),
  });

export const usersListQueryOptions = (params: UsersListParams) => {
  const defaults = usersSearchDefaults;
  const { q = defaults.q, orderBy = defaults.orderBy, role, sharedFirst, accounts = [], limit = appConfig.pageSizes.users } = params;
  const includeAnonymous = accounts.includes('anonymous') || undefined;
  const filters = { q, orderBy, role, sharedFirst, includeAnonymous };

  return infiniteQueryOptions({
    queryKey: keys.list.filtered(filters),
    ...tokenPaging(limit, (page, signal) => listUsers({ query: { ...filters, ...page }, signal })),
  });
};

/** How many addresses hold an unexpired system invitation. */
export const pendingSystemInvitesQueryOptions = () =>
  queryOptions({ queryKey: keys.pendingSystemInvites, queryFn: ({ signal }) => countSystemInvitations({ signal }) });

const useUserUpdateMutation = () => {
  const queryClient = useQueryClient();
  const listKey = keys.list.base;

  return useMutation<User, ApiError, MutationData<UpdateUserData> & { toastMessage: string }>({
    mutationKey: keys.update,
    mutationFn: ({ path, body }) => withStepUp(() => updateUser({ path, body })),
    onSuccess: (updatedUser, { toastMessage }) => {
      cacheUpdate(listKey, [updatedUser]);
      void queryClient.invalidateQueries({ queryKey: keys.detail.base });
      toaster.success(toastMessage);
    },
    onSettled: () => invalidateIfLastMutation(keys.all, listKey),
    gcTime: 1000 * 10,
  });
};

/** Saves the signed-in user's profile through `/me`, and anyone else's as an admin. */
export const useUpdateUser = (userId: string) => {
  const isSelf = useUserStore((state) => state.user?.id === userId);
  const selfMutation = useUpdateSelfMutation();
  const adminMutation = useUserUpdateMutation();

  const mutate = (
    body: UpdateMeData['body'],
    {
      toastMessage,
      onSuccess,
      onError,
    }: {
      /** Toasted by the mutation, also after the caller unmounts. */
      toastMessage: string;
      /** Runs only while the caller is still mounted. */
      onSuccess?: (user: User) => void;
      onError?: (error: ApiError) => void;
    },
  ) => {
    if (isSelf) return selfMutation.mutate({ body, toastMessage }, { onSuccess, onError });
    // A preference stays the user's own: the system update takes none.
    const { contrast: _contrast, languageCode: _languageCode, newsletter: _newsletter, ...profile } = body;
    adminMutation.mutate({ path: { userId }, body: profile, toastMessage }, { onSuccess, onError });
  };

  return { mutate, isPending: selfMutation.isPending || adminMutation.isPending };
};

export const useUserDeleteMutation = () => {
  const listKey = keys.list.base;

  return useMutation<BatchRefusals, ApiError, BaseUser[]>({
    mutationKey: keys.delete,
    mutationFn: (users) => withStepUp(() => deleteInBatches(users, (batch) => batchDeleteUsers({ body: { ids: batch.map(({ id }) => id) } }))),
    onSuccess: ({ refusedIds }, users) => {
      const deleted = users.filter(({ id }) => !refusedIds.includes(id));
      cacheRemove(listKey, deleted);
      const deletedIds = deleted.map(({ id }) => id);
      removeDetailQueriesById(keys.detail.base, deletedIds);
      toastDeleteResult('c:user', users.length, refusedIds.length);
    },
    onSettled: () => invalidateIfLastMutation(keys.all, listKey),
  });
};
