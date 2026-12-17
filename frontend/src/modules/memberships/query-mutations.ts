// review:unreviewed

import { onlineManager, type QueryKey, useMutation } from '@tanstack/react-query';
import { t } from 'i18next';
import type { InviteMembersResponse, MembershipBase, UpdateMembershipResponse } from 'sdk';
import { batchDeleteMembers, deleteInvitation, inviteMembers, updateMembership } from 'sdk';
import { getHideMoveOrder } from 'shared/utils/display-order';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up';
import { toaster, toastOffline } from '~/modules/common/toaster/toaster';
import { invalidateOnMembershipChange } from '~/modules/entities/channel-caches';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findMembership, getCachedMemberships } from '~/modules/me/memberships-cache';
import { meKeys } from '~/modules/me/query';
import { noteAnsweredMembership } from '~/modules/memberships/member-refresh';
import { memberQueryKeys, sendInBatches } from '~/modules/memberships/query';
import type {
  DeleteMembershipsVariables,
  Member,
  MemberListSnapshot,
  MembershipInviteVariables,
  MemberUpdateContext,
  UpdateMembershipVariables,
} from '~/modules/memberships/types';
import { reportInviteSend } from '~/modules/user/invite/invite-result';
import { getCurrentUser } from '~/modules/user/user-store';
import { cancelKeepingInvalidated } from '~/query/lists/cache-mutations';
import { forEachListQuery, isPagedList, listRows, mapListRows } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';
import type { ListPage } from '~/query/types';

const getMembershipChannelKey = (membership: Pick<MembershipBase, 'tenantId' | 'userId' | 'channelType' | 'channelId'>) =>
  [membership.tenantId, membership.userId, membership.channelType, membership.channelId].join(':');

/** @public */
export const getApiIncludedMembership = (entity: { included?: { membership?: MembershipBase } | null }) => entity.included?.membership;

/** An uncached list starts empty, or stays uncached with `onlyIfCached`. */
const writeMyMemberships = (write: (items: MembershipBase[]) => MembershipBase[], onlyIfCached = false) => {
  queryClient.setQueryData<ListPage<MembershipBase>>(meKeys.memberships, (oldData) => {
    const results = write(oldData?.results ?? []);
    if (!oldData) return onlyIfCached ? oldData : { results, totalSize: results.length };
    return { ...oldData, results, totalSize: results.length };
  });
};

const updateMyMembershipCache = (updatedMembership: Partial<MembershipBase> & { id: string }) =>
  writeMyMemberships((items) => items.map((item) => (item.id === updatedMembership.id ? { ...item, ...updatedMembership } : item)), true);

/** The membership's stream echo refetches nothing: the create puts its channel in the lists. */
export const addMyMembershipCache = (newMembership: MembershipBase) => {
  noteAnsweredMembership(newMembership.id);
  writeMyMemberships((items) => [...items, newMembership]);
};

/** @public Matches on channel identity, not on membership id. */
export const upsertMyMembershipCache = (membership: MembershipBase) => {
  const isSameChannel = (item: MembershipBase) => getMembershipChannelKey(item) === getMembershipChannelKey(membership);
  writeMyMemberships((items) =>
    items.some(isSameChannel) ? items.map((item) => (isSameChannel(item) ? membership : item)) : [...items, membership],
  );
};

/** Returns each list's previous data for rollback. */
const patchMemberLists = (key: QueryKey, mapItems: (members: Member[]) => Member[]) => {
  const previous: MemberListSnapshot[] = [];
  forEachListQuery<Member>(key, (queryKey, data) => {
    // A list's total moves only by the rows the write drops from that list.
    const items = listRows(data);
    const next = mapListRows(data, mapItems, mapItems(items).length - items.length);
    const emptied = isPagedList(next) && !listRows(next).length;
    const emptyPage = { pages: [{ results: [], totalSize: 0 }], pageParams: [''] };
    queryClient.setQueryData(queryKey, emptied ? emptyPage : next);
    previous.push([queryKey, data]);
  });
  return previous;
};

const restoreMemberLists = (previousLists: MemberListSnapshot[] = []) => {
  for (const [queryKey, previousData] of previousLists) queryClient.setQueryData(queryKey, previousData);
};

const invalidateInvites = ({ id: channelId, entityType: channelType, organizationId }: EnrichedChannel) => {
  void queryClient.invalidateQueries({ queryKey: memberQueryKeys.list.similarPending({ channelId, channelType }), refetchType: 'all' });
  void queryClient.invalidateQueries({ queryKey: memberQueryKeys.check(channelId) });
  invalidateOnMembershipChange(channelType, channelId, organizationId);
};

export const useInviteMemberMutation = () =>
  useMutation<InviteMembersResponse & { unsent: string[] }, ApiError, MembershipInviteVariables, undefined>({
    mutationKey: memberQueryKeys.update,
    mutationFn: async ({ body, path, query }) => {
      const { results, unsent } = await sendInBatches(body.emails, (emails) =>
        withStepUp(() => inviteMembers({ body: { ...body, emails }, path, query })),
      );
      return {
        results: results.flatMap((answer) => answer.results),
        outcomes: results.flatMap(({ outcomes }) => outcomes),
        refusedEmails: results.flatMap(({ refusedEmails }) => refusedEmails),
        draft: results.some(({ draft }) => draft),
        unsent,
      };
    },
    onSuccess: ({ outcomes, refusedEmails, draft, unsent }, { channel, shownOut }) => {
      invalidateInvites(channel);
      reportInviteSend({ outcomes, rejected: refusedEmails, unsent, draft }, shownOut, channel);
    },
  });

/** Withdraws a pending invitation: its row and links go. */
export const useWithdrawInvitationMutation = () =>
  useMutation<void, ApiError, { channel: EnrichedChannel; id: string }>({
    mutationKey: memberQueryKeys.delete,
    mutationFn: async ({ channel, id }) => {
      await deleteInvitation({ path: { tenantId: channel.tenantId, organizationId: channelOrganizationId(channel), invitationId: id } });
    },
    onSuccess: (_, { channel }) => invalidateInvites(channel),
  });

/** Showing a hidden channel needs to be online: its content is not kept for offline use. */
export const canShowNow = () => {
  if (onlineManager.isOnline()) return true;
  toastOffline();
  return false;
};

export const useMemberUpdateMutation = () =>
  useMutation<UpdateMembershipResponse, ApiError, UpdateMembershipVariables, MemberUpdateContext>({
    mutationKey: memberQueryKeys.update,
    mutationFn: ({ path, body }) => withStepUp(() => updateMembership({ body, path })),
    onMutate: async (variables) => {
      const { channelId, channelType, path, body } = variables;
      const { tenantId, organizationId, membershipId: id } = path;
      const membershipInfo = { id, ...body };

      const { hidden, displayOrder } = body;
      const myMemberships = getCachedMemberships();
      const wasHidden = myMemberships?.find((membership) => membership.id === id)?.hidden;
      if (myMemberships && displayOrder === undefined && hidden !== undefined && hidden !== wasHidden) {
        membershipInfo.displayOrder = getHideMoveOrder(myMemberships, channelType, hidden);
      }

      const context: MemberUpdateContext = { previousLists: [], toastMessage: t('c:success.update_resource', { resource: t('c:membership') }) };

      if (body?.hidden !== undefined) {
        context.toastMessage = t(`c:success.${body.hidden ? 'hide' : 'show'}_resource`, { resource: t(`c:${channelType}`) });
      } else if (body?.muted !== undefined) {
        context.toastMessage = t(`c:success.${body.muted ? 'mute' : 'unmute'}_resource`, { resource: t(`c:${channelType}`) });
      } else if (body?.role) {
        context.toastMessage = t('c:success.update_resource', { resource: t('c:role') });
      } else if (body?.displayOrder !== undefined) {
        context.toastMessage = t('c:success.update_resource', { resource: t('c:order') });
      }

      updateMyMembershipCache(membershipInfo);

      const similarKey = memberQueryKeys.list.similarMembers({ channelId, channelType, tenantId, organizationId });
      await cancelKeepingInvalidated(similarKey);
      context.previousLists = patchMemberLists(similarKey, (members) => updateMembers(members, membershipInfo));

      return context;
    },
    onSuccess: async (updatedMembership, { channelId, channelType, body, path: { tenantId, organizationId } }, { toastMessage }) => {
      noteAnsweredMembership(updatedMembership.id);
      updateMyMembershipCache(updatedMembership);
      // A memberships read in flight may predate this write and overwrite it: a fresh read replaces the running one.
      // Catchup, which awaits the running read, gets the fresh one.
      if (queryClient.getQueryState(meKeys.memberships)?.fetchStatus === 'fetching') {
        void queryClient.refetchQueries({ queryKey: meKeys.memberships, exact: true });
      }

      const similarKey = memberQueryKeys.list.similarMembers({ channelId, channelType, tenantId, organizationId });
      patchMemberLists(similarKey, (members) => updateMembers(members, updatedMembership));

      // Role-filtered lists must refetch when the role changes
      if (body.role) {
        void queryClient.invalidateQueries({
          queryKey: similarKey,
          predicate: ({ queryKey }) => queryKey.some((part) => typeof part === 'object' && part && 'role' in part && part.role),
          refetchType: 'all',
        });
      }

      invalidateOnMembershipChange(channelType, channelId, organizationId);

      toaster.success(toastMessage);
    },
    onError: (_, __, context) => {
      // Invalidate memberships to undo the optimistic update.
      void queryClient.invalidateQueries({ queryKey: meKeys.memberships, refetchType: 'active' });
      restoreMemberLists(context?.previousLists);
    },
  });

export const useMembershipsDeleteMutation = () =>
  useMutation<void, ApiError, DeleteMembershipsVariables, MemberListSnapshot[]>({
    mutationKey: memberQueryKeys.delete,
    mutationFn: async ({ path, body, query }) => {
      await batchDeleteMembers({ path, body, query });
    },
    onMutate: async (variables) => {
      const {
        members,
        query: { channelId, channelType },
        path: { tenantId, organizationId },
      } = variables;
      const ids = members.map(({ id }) => id);

      const similarKey = memberQueryKeys.list.similarMembers({ channelId, channelType, tenantId, organizationId });
      await cancelKeepingInvalidated(similarKey);

      return patchMemberLists(similarKey, (members) => members.filter(({ id }) => !ids.includes(id)));
    },
    onSuccess: (_, { query: { channelId, channelType }, path: { organizationId } }) => {
      invalidateOnMembershipChange(channelType, channelId, organizationId);
      toaster.success(t('c:success.remove_members'));
    },
    onError: (_, __, previousLists) => restoreMemberLists(previousLists),
  });

const updateMembers = (members: Member[], updatedMembership: { id: string } & Record<string, unknown>) =>
  members.map((member) =>
    member.membership.id === updatedMembership.id ? { ...member, membership: { ...member.membership, ...updatedMembership } } : member,
  );

/** A response carries hide, mute and menu order on the caller's own membership only. */
const hasMemberSettings = (membership: Partial<MembershipBase>): membership is MembershipBase =>
  membership.hidden !== undefined && membership.muted !== undefined && membership.displayOrder !== undefined;

/** @public Sets the caller's own role on a channel; an organization member without a membership of it joins with that role. */
export const useChangeEntityRoleMutation = () =>
  useMutation<MembershipBase, ApiError, { entity: EnrichedChannel; role: MembershipBase['role'] }>({
    mutationFn: async ({ entity, role }) => {
      if (!onlineManager.isOnline()) {
        toastOffline();
        throw new Error('offline');
      }

      const { id: channelId, entityType: channelType, tenantId } = entity;
      const membership = findMembership(getCachedMemberships() ?? [], channelId);
      const organizationId = channelOrganizationId(entity);

      if (membership) {
        const path = { membershipId: membership.id, tenantId, organizationId };
        const updated = await withStepUp(() => updateMembership({ body: { role }, path }));
        return { ...membership, ...updated };
      }

      const { email } = getCurrentUser();
      if (!email) throw new Error('An account without an address joins nothing');
      const result = await withStepUp(() =>
        inviteMembers({
          query: { channelId, channelType },
          path: { tenantId, organizationId },
          body: { emails: [email], role },
        }),
      );

      const created = result.results?.[0];
      if (!created || !hasMemberSettings(created)) throw new Error('Failed to create membership');
      return created;
    },
    onSuccess: (membership) => upsertMyMembershipCache(membership),
  });
