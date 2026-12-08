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
import { useUpdateSelfMutation } from '~/modules/me/query';
import { type accountSetValues, usersSearchDefaults } from '~/modules/user/search-params-schemas';
import type { BaseUser } from '~/modules/user/types';
import { useUserStore } from '~/modules/user/user-store';
import { cacheRemove, cacheUpdate, removeDetailQueriesById } from '~/query/basic/cache-mutations';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { createCacheFinder } from '~/query/basic/find-in-list-cache';
import { pageQuery, tokenPaging } from '~/query/basic/infinite-query-options';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';
import type { ListFilters, MutationData } from '~/query/types';

type UserFilters = ListFilters<NonNullable<ListUsersData['query']>>;
/** The list's params as the system route holds them: the account sets as a list, which the request turns into `includeAnonymous`. */
type UsersListParams = Omit<UserFilters, 'includeAnonymous'> & { accounts?: (typeof accountSetValues)[number][]; limit?: number };

const keys = { ...createEntityKeys<UserFilters>('user'), pendingSystemInvites: ['user', 'pendingSystemInvites'] as const };

export const userQueryKeys = keys;

const findUserInCache = createCacheFinder<User>('user');

export const userQueryOptions = (id: string) =>
  queryOptions({
    queryKey: keys.detail.byId(id),
    // include=mfa: the profile header shows the MFA setting to whoever the API returns it to
    queryFn: ({ signal }) => getUser({ path: { userId: id }, query: { include: 'mfa' }, signal }),
    placeholderData: () => findUserInCache(id),
  });

export const usersListQueryOptions = (params: UsersListParams) => {
  const defaults = usersSearchDefaults;
  const { q = defaults.q, orderBy = defaults.orderBy, role, accounts = [], limit = appConfig.pageSizes.users } = params;
  const includeAnonymous = accounts.includes('anonymous') || undefined;
  const filters = { q, orderBy, role, includeAnonymous };

  return infiniteQueryOptions({
    queryKey: keys.list.filtered(filters),
    ...tokenPaging((pageToken, signal) => listUsers({ query: { ...filters, ...pageQuery(limit, pageToken) }, signal })),
  });
};

/** How many addresses hold an unexpired system invitation. */
export const pendingSystemInvitesQueryOptions = () =>
  queryOptions({ queryKey: keys.pendingSystemInvites, queryFn: ({ signal }) => countSystemInvitations({ signal }) });

const useUserUpdateMutation = () => {
  const queryClient = useQueryClient();
  const listKey = keys.list.base;

  return useMutation<User, ApiError, MutationData<UpdateUserData>>({
    mutationKey: keys.update,
    mutationFn: ({ path, body }) => withStepUp(() => updateUser({ path, body })),
    onSuccess: (updatedUser) => {
      cacheUpdate(listKey, [updatedUser]);
      queryClient.invalidateQueries({ queryKey: keys.detail.base });
    },
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, listKey),
    gcTime: 1000 * 10,
  });
};

/** Saves a user's profile: the signed-in user's through `/me`, which also updates the user store, anyone else's as an admin. */
export const useUpdateUser = (userId: string) => {
  const isSelf = useUserStore((state) => state.user?.id === userId);
  const selfMutation = useUpdateSelfMutation();
  const adminMutation = useUserUpdateMutation();

  const mutate = (body: UpdateMeData['body'], options?: { onSuccess?: (user: User) => void }) => {
    if (isSelf) return selfMutation.mutate(body, options);
    // A preference stays the user's own: the system update takes none.
    const { contrast: _contrast, languageCode: _languageCode, newsletter: _newsletter, ...profile } = body;
    adminMutation.mutate({ path: { userId }, body: profile }, options);
  };

  return { mutate, isPending: selfMutation.isPending || adminMutation.isPending };
};

export const useUserDeleteMutation = () => {
  const queryClient = useQueryClient();
  const listKey = keys.list.base;

  return useMutation<void, ApiError, BaseUser[]>({
    mutationKey: keys.delete,
    mutationFn: async (users) => {
      const ids = users.map(({ id }) => id);
      await withStepUp(() => batchDeleteUsers({ body: { ids } }));
    },
    onSuccess: (_, users) => {
      cacheRemove(listKey, users);
      const ids = users.map(({ id }) => id);
      removeDetailQueriesById(queryClient, keys.detail.base, ids);
    },
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, listKey),
  });
};
