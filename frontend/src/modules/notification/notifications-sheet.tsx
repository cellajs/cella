// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { BellIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListNotificationsResponse } from 'sdk';
import { useRelativeDate } from '~/hooks/use-relative-date';
import { ContentPlaceholder, ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { Spinner } from '~/modules/common/spinner';
import { getProductRoute, pageTopHashNav } from '~/modules/entities/channel-route';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { NavSheetDivider } from '~/modules/navigation/nav-sheet-divider';
import { NavSheetFrame } from '~/modules/navigation/nav-sheet-frame';
import { navigationStore } from '~/modules/navigation/navigation-store';
import { notificationsQueryOptions, useMarkNotificationsReadMutation } from '~/modules/notification/query';
import { UnreadCountBadge } from '~/modules/notification/unread-nav-badge';
import { Button } from '~/modules/ui/button';
import { isModifiedClick } from '~/utils/is-modified-click';

/** Mentions and addressed activity only: ambient posts are covered by the menu sheet's unseen badges. */
export function NotificationsSheet() {
  const { t } = useTranslation();
  const { data, isLoading, error } = useQuery(notificationsQueryOptions());
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const { mutate: markRead } = useMarkNotificationsReadMutation();

  const items = data?.results ?? [];
  const hasUnread = (data?.unreadCount ?? 0) > 0;
  // The listed rows count too: a system admin is told of organizations they hold no membership in
  const organizationIds = new Set([...(myMemberships?.results ?? []), ...items].map(({ organizationId }) => organizationId));
  const showOrganization = organizationIds.size > 1;

  return (
    <NavSheetFrame>
      <div className="bg-card sticky top-0 z-10">
        <div className="flex min-h-16 items-center justify-between gap-2 px-5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            {t('c:notifications')}
            <UnreadCountBadge />
          </h2>
          {hasUnread && (
            <Button variant="ghost" size="sm" onClick={() => markRead({})}>
              {t('c:mark_all_read')}
            </Button>
          )}
        </div>
        <NavSheetDivider />
      </div>

      {isLoading && (
        <div className="flex flex-1 items-center justify-center">
          <Spinner size="lg" />
        </div>
      )}
      {!data && error && <ErrorPlaceholder error={error} className="flex-1" />}
      {data && items.length === 0 && (
        <ContentPlaceholder icon={BellIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:notifications') }} className="flex-1" />
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-1 px-3 pt-2 pb-62">
          {items.map((notification) => (
            <NotificationRow
              key={notification.id}
              notification={notification}
              showOrganization={showOrganization}
              onOpen={() => markRead({ threadId: notification.threadId })}
            />
          ))}
        </ul>
      )}
    </NavSheetFrame>
  );
}

interface NotificationRowProps {
  notification: ListNotificationsResponse['results'][number];
  /** Shows the avatar of an organization on the rows homed in it; true for a reader in more than one organization. */
  showOrganization: boolean;
  /** Called for an unread row. */
  onOpen: () => void;
}

function NotificationRow({ notification, showOrganization, onOpen }: NotificationRowProps) {
  const { t } = useTranslation();
  const relativeDate = useRelativeDate(notification.createdAt);
  const route = getProductRoute(notification);

  const openNotification = (event: MouseEvent) => {
    // No id: this sheet opens as `navSheetId` from the bars, and as `notifications-sheet` over the menu sheet.
    if (!isModifiedClick(event) && !navigationStore.getState().keepNavOpen) {
      sheeter.getState().removeAll();
      navigationStore.getState().setNavSheetOpen(null);
    }
    if (!notification.readAt) onOpen();
  };

  const { actor, channel, organization, subjectName } = notification;
  // A subject homed in the organization identifies no channel
  const hasChannel = notification.channelType !== 'organization';
  const home = hasChannel ? channel : showOrganization && organization;
  const content = (
    <>
      <span className="relative shrink-0 group-data-read/notification:opacity-70">
        <EntityAvatar entity={actor ?? { id: 'unknown', entityType: 'user' }} className="size-8" />
        {home && (
          <EntityAvatar
            aria-hidden={hasChannel}
            entity={home}
            className="ring-accent group-data-read/notification:ring-card absolute -right-1 -bottom-1 size-4 rounded-sm ring-2"
          />
        )}
      </span>
      {/* Each kind has both keys */}
      <span className="group-data-read/notification:text-muted-foreground min-w-0 text-sm wrap-break-word">
        <KeyedTrans
          t={t}
          i18nKey={hasChannel ? `c:notification.${notification.kind}` : `c:notification.${notification.kind}.no_channel`}
          values={{
            actor: actor?.givenName || actor?.name || t('c:someone'),
            subject: subjectName || t('c:unknown'),
            channel: channel?.name || t('c:unknown'),
          }}
          components={{ strong: <strong className="font-semibold" /> }}
        />{' '}
        <span className="text-muted-foreground text-xs whitespace-nowrap">
          <span aria-hidden className="mr-1">
            ·
          </span>
          {relativeDate}
        </span>
      </span>
    </>
  );

  return (
    <li>
      {/* `route` spreads after `pageTopHashNav`: a product's own page may name a section by its hash */}
      <Link
        {...pageTopHashNav}
        {...route}
        onClick={openNotification}
        draggable={false}
        data-read={!!notification.readAt || undefined}
        className="group/notification focus-effect hover:bg-hover not-data-read:bg-accent not-data-read:hover:bg-accent/80 flex w-full items-start gap-3 rounded-md p-2 text-left"
      >
        {content}
      </Link>
    </li>
  );
}
