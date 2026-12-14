// review:unreviewed

import { onlineManager, useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
// biome-ignore lint/style/noRestrictedImports: colocated mutation for an imperative leave-entity flow tied to a confirmation dialog.
import { type ChannelBase, leaveMembership } from 'sdk';
import { appConfig } from 'shared';
import type { CallbackArgs } from '~/modules/common/data-table/types';
import { toaster, toastOffline } from '~/modules/common/toaster/toaster';
import { invalidateMemberships } from '~/modules/me/memberships-cache';
import { cacheRemove } from '~/query/lists/cache-mutations';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';

interface LeaveChannelOptions {
  /** Where to navigate after leaving; `null` stays on the page. */
  redirectPath?: string | null;
  callback?: (args: CallbackArgs) => void;
}

export interface LeaveChannelProps extends LeaveChannelOptions {
  channel: ChannelBase;
}

/** @public Offline, `leave` only warns. */
export function useLeaveChannel(channel: ChannelBase, { redirectPath = appConfig.defaultRedirectPath, callback }: LeaveChannelOptions = {}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const { mutate, isPending } = useMutation({
    mutationFn: () => leaveMembership({ body: { channelId: channel.id, channelType: channel.entityType } }),
    onSuccess: () => {
      toaster.success(t('c:success.leave_channel', { name: channel.name }));
      if (redirectPath !== null) void navigate({ to: redirectPath, replace: true });

      // Directly remove entity from list cache so menu updates immediately
      const keys = getEntityQueryKeys(channel.entityType);
      cacheRemove(keys.list.base, [channel]);
      void queryClient.invalidateQueries({ queryKey: keys.detail.base });

      // Invalidate memberships so the menu rebuilds
      invalidateMemberships();

      callback?.({ status: 'success' });
    },
  });

  const leave = () => {
    if (!onlineManager.isOnline()) return toastOffline();
    mutate();
  };

  return { leave, isPending };
}
