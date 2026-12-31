// review:unreviewed

import { hashKey, onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { Suspense, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { Organization } from 'sdk';
import { isRecord } from 'shared/utils/as-record';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { toastOffline } from '~/modules/common/toaster/toaster';
import type { EnrichedChannel } from '~/modules/entities/types';
import { Button } from '~/modules/ui/button';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { queryClient } from '~/query/query-client';
import { lazyNamed } from '~/utils/lazy-named';
import { tw } from '~/utils/tw';

const ChannelInvitationsList = lazyNamed(() => import('~/modules/memberships/channel-invitations-list'), 'ChannelInvitationsList');

const hasIncluded = (channel: unknown): channel is Pick<Organization, 'included'> => isRecord(channel) && isRecord(channel.included);
const countsOf = (channel: unknown) => (hasIncluded(channel) ? channel.included.counts : undefined);

export function ChannelInvitationsCount({ channel }: { channel: EnrichedChannel }) {
  const { t } = useTranslation();
  const buttonRef = useRef<HTMLButtonElement>(null);
  // `channel` is the row the bar opened with: an open sheet reads its current count from the cached detail
  const counts = countsOf(useCachedDetail(channel)) ?? countsOf(channel);

  const pending = counts?.membership?.pending;
  if (!pending) return null;

  return (
    <>
      <span aria-hidden className="text-muted-foreground">
        ·
      </span>
      <Button
        ref={buttonRef}
        variant="link"
        size="auto"
        className="shrink-0"
        onClick={() => (onlineManager.isOnline() ? openChannelInvitationsSheet(channel, buttonRef) : toastOffline('c:offline.open_invitations'))}
      >
        {t('c:resource_count', { count: pending, resource: t('c:pending') })}
      </Button>
    </>
  );
}

/** Starts no fetch: the detail refetch after a membership change updates this value. */
function useCachedDetail({ entityType, id }: EnrichedChannel) {
  const queryKey = getEntityQueryKeys(entityType).detail.byId(id);
  const keyHash = hashKey(queryKey);

  return useSyncExternalStore(
    (onStoreChange) =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === keyHash) onStoreChange();
      }),
    () => queryClient.getQueryData(queryKey),
  );
}

function openChannelInvitationsSheet(channel: EnrichedChannel, triggerRef: TriggerRef) {
  sheeter.getState().create(
    <div className="container w-full">
      <Suspense>
        <ChannelInvitationsList channel={channel} />
      </Suspense>
    </div>,
    {
      id: `pending-invites-${channel.id}`,
      triggerRef,
      side: 'right',
      title: i18n.t('c:pending_invitations'),
      description: <NamedText i18nKey="c:pending_invitations.text" name={channel.name} />,
      // As wide as the members sheet it opens over (`TabSheet`)
      className: tw('sm:w-[80vw] lg:max-w-7xl'),
    },
  );
}
