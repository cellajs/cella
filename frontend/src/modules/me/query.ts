// review:unreviewed

import { queryOptions, useMutation } from '@tanstack/react-query';
import { t } from 'i18next';
import type {
  AcceptInvitationResponse,
  AcceptInvitationTokenResponse,
  DeleteAuthorizedAppData,
  DeleteAuthorizedAppResponse,
  DeleteMeResponse,
  UpdateMeData,
  User,
} from 'sdk';
import {
  acceptInvitation,
  acceptInvitationToken,
  confirmInvitationAddress,
  declineInvitation,
  deleteAuthorizedApp,
  deleteMe,
  listAuthorizedApps,
  listMyInvitations,
  listMyMemberships,
  updateMe,
} from 'sdk';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up/step-up';
import { toaster } from '~/modules/common/toaster/toaster';
import { fetchAndSetMe } from '~/modules/me/fetch-and-set-me';
import { userQueryKeys } from '~/modules/user/query';
import { userStore } from '~/modules/user/user-store';
import { cacheRemove, cacheUpdate } from '~/query/lists/cache-mutations';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { readWholeList } from '~/query/lists/read-whole-list';
import { queryClient } from '~/query/query-client';
import { takenSlugMeta } from '~/query/query-meta';
import type { MutationData } from '~/query/types';

export const meKeys = {
  all: ['me'] as const,
  invites: ['me', 'invites'] as const,
  authorizedApps: ['me', 'authorized-apps'] as const,
  memberships: ['me', 'memberships'] as const,
  update: { info: ['me', 'update', 'info'] as const },
  delete: {
    authorizedApp: ['me', 'delete', 'authorized-app'] as const,
    self: ['me', 'delete', 'self'] as const,
  },
  handleInvitation: ['me', 'handle-invitation'] as const,
  acceptInvitationToken: ['me', 'accept-invitation-token'] as const,
  confirmInvitationAddress: ['me', 'confirm-invitation-address'] as const,
};

/** Never persisted: the guards read it as `static`, and a stored entry would pass a session revoked between visits. */
export const meQueryOptions = () => queryOptions({ queryKey: meKeys.all, queryFn: fetchAndSetMe, meta: { persist: false } });

/** Loads the cached profile at any age, fetching only when none is cached; a fetch also sets the user store. */
export const loadMe = () => queryClient.query({ ...meQueryOptions(), staleTime: 'static' });

export const meAuthorizedAppsQueryOptions = () =>
  queryOptions({
    queryKey: meKeys.authorizedApps,
    queryFn: () => readWholeList((page) => listAuthorizedApps({ query: page })),
  });

export const meInvitationsQueryOptions = () =>
  queryOptions({ queryKey: meKeys.invites, queryFn: () => readWholeList((page) => listMyInvitations({ query: page })) });

export const useUpdateSelfMutation = () =>
  useMutation<User, ApiError, { body: UpdateMeData['body']; toastMessage?: string }>({
    mutationKey: meKeys.update.info,
    meta: takenSlugMeta,
    mutationFn: ({ body }) => updateMe({ body }),
    onSuccess: (updatedUser, { toastMessage }) => {
      applyUpdatedSelf(updatedUser);
      if (toastMessage) toaster.success(toastMessage);
    },
    gcTime: 1000 * 10,
  });

/** Deletes the signed-in account; the caller signs out. */
export const useDeleteSelfMutation = () =>
  useMutation<DeleteMeResponse, ApiError, void>({
    mutationKey: meKeys.delete.self,
    mutationFn: () => withStepUp(() => deleteMe()),
  });

export function applyUpdatedSelf(updatedUser: User) {
  queryClient.setQueryData(userQueryKeys.detail.byId(updatedUser.id), updatedUser);
  // The system users table opens its edit sheet from its row, and only a refetch restores the row's system role.
  cacheUpdate(userQueryKeys.list.base, [updatedUser]);
  void queryClient.invalidateQueries({ queryKey: userQueryKeys.list.base });
  userStore.getState().updateUser(updatedUser);
}

/** No abort signal: catchup awaits this read. Stale only when invalidated: signals and catchup keep it current. */
export const myMembershipsQueryOptions = () =>
  queryOptions({
    queryKey: meKeys.memberships,
    queryFn: () => readWholeList((page) => listMyMemberships({ query: page })),
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Accepts or declines an invitation listed in-app, by its id. */
export const useHandleInvitationMutation = () =>
  useMutation<AcceptInvitationResponse, ApiError, { invitationId: string; action: 'accept' | 'decline' }>({
    mutationKey: meKeys.handleInvitation,
    mutationFn: ({ invitationId, action }) => (action === 'accept' ? acceptInvitation : declineInvitation)({ path: { invitationId } }),
    onSuccess: (_organization, { invitationId, action }) => applySettledInvitation(invitationId, action),
  });

/** `invitationId` is `null` for a token accept, whose response identifies no invitation: the invitation list refetches. */
async function applySettledInvitation(invitationId: string | null, action: 'accept' | 'decline') {
  // An accept can add an organization, and home's create prompt reads that list
  if (action === 'accept') void queryClient.invalidateQueries({ queryKey: getEntityQueryKeys('organization').list.base });
  await queryClient.invalidateQueries({ queryKey: meKeys.memberships });

  if (invitationId) {
    queryClient.setQueryData(meInvitationsQueryOptions().queryKey, (oldData) => {
      if (!oldData) return oldData;
      const results = oldData.results.filter((invite) => invite.invitation.id !== invitationId);
      return { ...oldData, results, totalSize: oldData.totalSize - (oldData.results.length - results.length) };
    });
  } else {
    void queryClient.invalidateQueries({ queryKey: meKeys.invites });
  }

  toaster.success(t(action === 'accept' ? 'c:success.accept_invitation' : 'c:success.decline_invitation'));
}

/** A rejection for an invited address the account lacks gets no toast: the accept step offers a link. */
export const useAcceptInvitationTokenMutation = () =>
  useMutation<AcceptInvitationTokenResponse, ApiError, void>({
    mutationKey: meKeys.acceptInvitationToken,
    mutationFn: () => acceptInvitationToken(),
    onSuccess: () => applySettledInvitation(null, 'accept'),
    meta: { suppressGlobalErrorToast: (error: ApiError) => error.type === 'invitation_address_unproven' },
  });

/** Emails the invited address a link that adds the address to the signed-in account and lets the account join. */
export const useConfirmInvitationAddressMutation = () =>
  useMutation<void, ApiError, void>({
    mutationKey: meKeys.confirmInvitationAddress,
    mutationFn: async () => {
      await confirmInvitationAddress();
    },
  });

/** Revoking a consent deletes its tokens server-side. */
export const useRevokeAuthorizedAppMutation = () =>
  useMutation<DeleteAuthorizedAppResponse, ApiError, MutationData<DeleteAuthorizedAppData>>({
    mutationKey: meKeys.delete.authorizedApp,
    mutationFn: ({ path }) => deleteAuthorizedApp({ path }),
    onSuccess: (_data, { path: { authorizedAppId } }) => {
      cacheRemove(meKeys.authorizedApps, [{ id: authorizedAppId }]);
      toaster.success(t('c:success.revoke_resource', { resource: t('c:authorized_app') }));
    },
    onError: (error) => console.error('Error revoking authorized app:', error),
  });
