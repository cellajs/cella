// review:unreviewed

import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { ChannelBase, UserBase } from 'sdk';
import { appConfig } from 'shared';
import { useBreakpointAbove, useBreakpointBelow } from '~/hooks/use-breakpoints';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { MiddleCut } from '~/modules/common/middle-cut';
import { type CoverEdit, PageCover } from '~/modules/common/page/cover';
import { getChannelRoute, pageTopHashNav } from '~/modules/entities/channel-route';
import type { EnrichedChannel } from '~/modules/entities/types';
import { cn } from '~/utils/cn';

/** What a page's header shows: from `xl` the tab row holds the `line` header's title and panel. */
export interface PageHeaderContent {
  entity: ChannelBase | UserBase;
  panel?: ReactNode;
  subline?: ReactNode;
  nameEnd?: ReactNode;
  avatarBadge?: ReactNode;
  /** Root first. */
  parents?: EnrichedChannel[];
  /** The page's More button, placed by `appConfig.navigation.moreMenu`. */
  more?: ReactNode;
}

interface PageHeaderProps extends PageHeaderContent {
  cover?: CoverEdit;
  /** The page's tab row takes this content as its `header`. */
  hasTabRow?: boolean;
}

export const useTitleInTabRow = () => useBreakpointAbove('xl') && appConfig.theme.pageHeader === 'line';

/** The More button after the title; `PageTitle` places it, wherever the title shows. */
const showsMoreAfterTitle = () => appConfig.navigation.moreMenu === 'title';

/** The More button at the end of the tab bar: at `tabs`, and at `header` where the title moves into the tab bar. */
export const showsMoreInTabRow = (titleInTabRow: boolean) =>
  appConfig.navigation.moreMenu === 'tabs' || (titleInTabRow && appConfig.navigation.moreMenu === 'header');

export function PageHeader({ cover, hasTabRow, ...header }: PageHeaderProps) {
  const titleInTabRow = useTitleInTabRow();
  if (hasTabRow && titleInTabRow) return <div id={pageTopHashNav.hash} />;

  // A page without a tab bar keeps the button at the header's end
  const endMore = appConfig.navigation.moreMenu === 'header' || (!hasTabRow && !showsMoreAfterTitle()) ? header.more : undefined;
  const end = (header.panel || endMore) && (
    <div className="flex items-center gap-2">
      {header.panel}
      {endMore}
    </div>
  );

  if (appConfig.theme.pageHeader === 'line') {
    // 68 px high, its content centered 32 px from the top like the sidebar's first button; lower on a phone, which has no sidebar
    return (
      <header
        id={pageTopHashNav.hash}
        className="container flex min-h-17 flex-wrap items-center gap-x-5 gap-y-1.5 pb-1 max-sm:min-h-14 max-sm:gap-x-2.5"
      >
        <PageTitle {...header} />
        {end}
      </header>
    );
  }

  const { entity, avatarBadge } = header;
  const isUser = entity.entityType === 'user';

  return (
    <div className="relative w-full">
      <PageCover id={entity.id} url={entity.bannerUrl} edit={cover} />

      <div className="bg-background/50 dark:bg-background/75 absolute bottom-0 flex min-h-16 w-full p-1 backdrop-blur-xs" id={pageTopHashNav.hash}>
        <div className={cn('relative shrink-0', isUser ? 'mx-3 -mt-12 size-20 sm:-mt-15 sm:size-26' : 'mx-2 my-1 size-12')}>
          <EntityAvatar entity={entity} className={cn('size-full', isUser && 'ring-4 ring-black/10')} />
          {avatarBadge}
        </div>

        <div className="flex flex-col truncate py-1 pl-1">
          <div className="mb-1 flex min-w-0 items-center gap-1">
            <h1 className="leading-6 font-semibold max-sm:line-clamp-2 max-sm:wrap-break-word max-sm:whitespace-normal sm:truncate md:text-xl">
              {entity.name}
            </h1>
            {showsMoreAfterTitle() && header.more}
          </div>

          <div className="flex items-center gap-2 text-sm">
            <PageContext {...header} />
          </div>
        </div>
        {end && <div className="ml-auto flex items-center p-2">{end}</div>}
      </div>
    </div>
  );
}

export function PageTitle(header: PageHeaderContent) {
  const { entity, subline, parents = [], nameEnd, avatarBadge, more } = header;
  const hasContext = subline != null || parents.length > 0;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5">
      <div className={cn('relative shrink-0', entity.entityType === 'user' ? 'size-12 *:data-[slot=button]:size-6' : 'size-8')}>
        <EntityAvatar entity={entity} className="size-full" />
        {avatarBadge}
      </div>
      <div className="flex min-w-0 flex-col">
        <div className="flex min-w-0 items-center gap-0.5">
          <h1 className="truncate text-base leading-6 font-semibold">{entity.name}</h1>
          {nameEnd}
          {showsMoreAfterTitle() && more}
        </div>
        {hasContext && (
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <PageContext {...header} />
          </div>
        )}
      </div>
    </div>
  );
}

function PageContext({ entity, subline, parents = [] }: PageHeaderContent) {
  return (
    subline ?? (
      <p className="text-muted-foreground flex min-w-0 items-center gap-1 pr-1">
        <ContextLine type={entity.entityType} ancestors={parents} />
        {appConfig.mode === 'development' && <span className="mt-0.5 ml-2 text-xs opacity-50 max-sm:hidden">{entity.id}</span>}
      </p>
    )
  );
}

/** Reads like "Project in Course (Class, Group) by Organization". */
function ContextLine({ type, ancestors }: { type: (ChannelBase | UserBase)['entityType']; ancestors: EnrichedChannel[] }) {
  const { t } = useTranslation();
  const isMobile = useBreakpointBelow('sm');

  const organization = ancestors.find((ancestor) => ancestor.entityType === 'organization');
  const [channel, ...subChannels] = ancestors.filter((ancestor) => ancestor.entityType !== 'organization');

  const label = t(`c:${type}`);
  const trail = channel && <ChannelTrail channel={channel} subChannels={isMobile ? [] : subChannels} />;
  const organizationLink = organization && !isMobile && <ContextLink channel={organization} />;

  if (!trail && !organizationLink) return <span className="text-foreground">{label}</span>;

  const placement = trail && organizationLink ? 'in_by' : trail ? 'in' : 'by';
  return (
    <Trans
      t={t}
      i18nKey={`c:entity_context.${placement}`}
      values={{ type: label, channel: channel?.name, organization: organization?.name }}
      components={{
        type: <span className="text-foreground" />,
        ...(trail && { channel: trail }),
        ...(organizationLink && { organization: organizationLink }),
      }}
    />
  );
}

function ChannelTrail({ channel, subChannels }: { channel: EnrichedChannel; subChannels: EnrichedChannel[] }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <ContextLink channel={channel} className="max-w-48" />
      {subChannels.length > 0 && (
        <span className="flex min-w-0 items-center">
          (
          {subChannels.map((subChannel, index) => (
            <Fragment key={subChannel.id}>
              {index > 0 && <span className="mr-1">,</span>}
              <ContextLink channel={subChannel} className="max-w-32" />
            </Fragment>
          ))}
          )
        </span>
      )}
    </span>
  );
}

function ContextLink({ channel, className }: { channel: EnrichedChannel; className?: string }) {
  const route = getChannelRoute(channel);
  return (
    <Link
      to={route.to}
      params={route.params}
      {...pageTopHashNav}
      draggable={false}
      className={cn(
        'focus-effect focus-inset link-reveal text-muted-foreground hover:text-foreground -m-1 flex min-w-0 rounded-sm p-1 transition-colors',
        className,
      )}
    >
      <MiddleCut text={channel.name} />
    </Link>
  );
}
