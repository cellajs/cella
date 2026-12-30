// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { UsersIcon } from 'lucide-react';
import { createContext, type ReactNode, use } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type EntityRole, hierarchy, isSwitchOn, isUnpublishedDraft } from 'shared';
import { lowercaseLabel } from 'shared/i18n-text';
import { getProductModule } from '~/lib/entity-modules';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import type { IconComponent } from '~/modules/common/icons/types';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { PlaceholderCover } from '~/modules/common/placeholder-cover';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { getChannelRoute, pageTopHashNav } from '~/modules/entities/channel-route';
import type { ChannelTileEntity, EnrichedChannel } from '~/modules/entities/types';
import { findMembership } from '~/modules/me/memberships-cache';
import { meInvitationsQueryOptions, myMembershipsQueryOptions } from '~/modules/me/query';
import { JoinedButton } from '~/modules/memberships/joined-button';
import { Badge } from '~/modules/ui/badge';
import { Card } from '~/modules/ui/card';
import { MemberAvatarGroup } from '~/modules/user/member-avatar';
import { cn } from '~/utils/cn';
import { formatCount } from '~/utils/format-count';
import { dateFull, dateShort } from '~/utils/format-date';
import { upperFirst } from '~/utils/upper-first';

const ChannelTileContext = createContext<ChannelTileEntity | null>(null);

interface ChannelTileCardProps {
  entity: ChannelTileEntity;
  className?: string;
  children: ReactNode;
}

interface ChannelTileProps {
  entity: ChannelTileEntity;
  /** Default: `<ChannelTileMembership />`; a grid of another user's channels passes `null`. */
  membership?: ReactNode;
}

/** The default tile, composed from the parts. */
export function ChannelTile({ entity, membership }: ChannelTileProps) {
  return (
    <ChannelTileCard entity={entity}>
      <ChannelTileBanner overlay={<ChannelTileMembers />} />
      <ChannelTileFooter>
        <ChannelTileDescription />
        {membership === undefined ? <ChannelTileMembership /> : membership}
        <ChannelTileMemberCount />
      </ChannelTileFooter>
    </ChannelTileCard>
  );
}

/** Hands the entity to its parts, and draws the tile link's focus ring and press state. */
export function ChannelTileCard({ entity, className, children }: ChannelTileCardProps) {
  return (
    <ChannelTileContext value={entity}>
      <Card
        className={cn(
          // The edge draws over the content to stay visible on a white cover
          'has-[.tile-link:active]:press after:inset-ring-foreground/10 more-contrast:after:inset-ring-(--edge-raised) focus-ring:has-[.tile-link:focus-visible]:ring-2 focus-ring:has-[.tile-link:focus-visible]:ring-ring focus-ring:has-[.tile-link:focus-visible]:ring-offset-2 focus-ring:has-[.tile-link:focus-visible]:ring-offset-background relative gap-0 overflow-hidden border-0 py-0 transition after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:inset-ring sm:gap-0 sm:py-0',
          className,
        )}
      >
        {children}
      </Card>
    </ChannelTileContext>
  );
}

export function ChannelTileBanner({ overlay, children }: { overlay?: ReactNode; children?: ReactNode }) {
  const entity = useTileEntity();
  return (
    <div className="relative">
      <TileLink className="block">
        <div
          // A min height would transfer through the aspect ratio into a min width wider than a phone's column
          className="relative flex aspect-9/4 flex-col bg-cover bg-center sm:aspect-5/2"
          style={entity.bannerUrl ? { backgroundImage: `url(${entity.bannerUrl})` } : {}}
        >
          {!entity.bannerUrl && <PlaceholderCover id={entity.id} />}
          {/* Reaches past the cover's edge: a subpixel press offset would show a row of unblurred cover */}
          <div className="bg-background/50 group-hover/tile-link:bg-background/70 dark:bg-background/75 dark:group-hover/tile-link:bg-background/85 mt-auto -mb-px flex min-h-14 items-center gap-3 px-4 py-2 backdrop-blur-xs transition-colors">
            {children ?? <ChannelTileHeading />}
          </div>
        </div>
      </TileLink>
      {/* Outside the tile link: overlay parts are links and buttons of their own */}
      {overlay}
    </div>
  );
}

function useTileEntity(): ChannelTileEntity {
  const entity = use(ChannelTileContext);
  if (!entity) throw new Error('ChannelTile parts render inside a ChannelTileCard');
  return entity;
}

/** The card styles itself from this link's `tile-link` class. */
function TileLink({ className, children }: { className?: string; children: ReactNode }) {
  const entity = useTileEntity();
  return (
    <Link
      {...getChannelRoute(entity)}
      {...pageTopHashNav}
      draggable={false}
      className={cn('group/tile-link tile-link focus-visible:outline-hidden', className)}
    >
      {children}
    </Link>
  );
}

export function ChannelTileHeading({ leading, meta }: { leading?: ReactNode; meta?: ReactNode }) {
  const { t } = useTranslation();
  const entity = useTileEntity();
  return (
    <>
      {leading ?? <EntityAvatar className="size-8 sm:size-10" entity={entity} />}
      <div className="flex grow flex-col gap-0.5 truncate">
        <div className="inline-flex items-center gap-2 truncate text-sm leading-5 font-semibold">
          <span className="truncate">
            <HighlightText text={entity.name} />
          </span>
          {isUnpublishedDraft(entity) && <Badge variant="secondary">{t('c:draft')}</Badge>}
          {entity.archived && <Badge variant="secondary">{t('c:archived')}</Badge>}
        </div>
        {meta ?? <ChannelTileStats />}
      </div>
    </>
  );
}

export function ChannelTileStats() {
  const { t } = useTranslation();
  const entity = useTileEntity();
  const counts = entity.included?.counts;
  const postTypes = appConfig.memberCountProductTypes.filter((type) => isSwitchOn({ product: type }) && counts?.entities?.[type] !== undefined);
  const lastPostedAt = counts?.activity?.[appConfig.memberCountProductTypes[0]]?.created ?? null;
  const shownDate = lastPostedAt ? new Date(lastPostedAt) : entity.createdAt;
  const dateText = dateShort(shownDate, appConfig.listDatePrecision);
  const dateLabel = t(lastPostedAt ? 'c:last_post_on' : 'c:created_on', { date: dateFull(shownDate) });

  return (
    <div className="text-muted-foreground inline-flex items-center gap-2 truncate text-xs sm:text-sm">
      {postTypes.map((type) => {
        const count = counts?.entities?.[type] ?? 0;
        return <TileCount key={type} icon={getProductModule(type)?.memberStatIcon} count={count} resource={t(`c:${type}`, { count })} />;
      })}
      {postTypes.length > 0 && <span aria-hidden="true">·</span>}
      <TooltipButton toolTipContent={dateLabel}>
        <span>
          <span aria-hidden="true">{dateText && upperFirst(dateText)}</span>
          <span className="sr-only">{dateLabel}</span>
        </span>
      </TooltipButton>
    </div>
  );
}

interface TileCountProps {
  icon?: IconComponent;
  count: number;
  /** The counted noun, already pluralized for `count`. */
  resource: string;
}

function TileCount({ icon: Icon, count, resource }: TileCountProps) {
  const { t } = useTranslation();
  const label = t('c:resource_count', { count, resource });
  return (
    <TooltipButton toolTipContent={label}>
      <span className="inline-flex items-center gap-1">
        {Icon && <Icon className="size-3.5" />}
        <span aria-hidden="true">{formatCount(count)}</span>
        <span className="sr-only">{label}</span>
      </span>
    </TooltipButton>
  );
}

/** Banner overlay of the member previews a row read with `include=members` carries. */
export function ChannelTileMembers() {
  const entity = useTileEntity();
  const members = entity.included?.members;
  if (!members?.length) return null;

  const role = hierarchy.getMostPrivilegedRole(entity.entityType);
  const total = Math.max(members.length, entity.included?.counts?.membership?.[role] ?? 0);

  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 bottom-14 flex items-center justify-center [&_button]:pointer-events-auto">
      <MemberAvatarGroup members={members} total={total} itemClassName="size-8 sm:size-10" />
    </div>
  );
}

/** Area below the banner. */
export function ChannelTileFooter({ children }: { children: ReactNode }) {
  return <div className="flex grow flex-wrap content-between items-center gap-3 px-4 py-3 empty:hidden">{children}</div>;
}

/** Renders nothing for a row without a `description` field. */
export function ChannelTileDescription() {
  const { t } = useTranslation();
  const { description } = useTileEntity();
  if (description === undefined) return null;
  return (
    <p className="text-muted-foreground w-full text-sm">
      {(description && descriptionPreview(description)) || t('c:no_resource', { resource: t('c:description') })}
    </p>
  );
}

function descriptionPreview(html: string) {
  const text = html
    .replace(/<[^<>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&(?:#39|apos);/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > 200 ? `${text.slice(0, 200).trimEnd()}…` : text;
}

/** The viewer's own state; the pending-invite badge shows only once the invites list is cached. */
export function ChannelTileMembership({ fallback = null }: { fallback?: ReactNode }) {
  const { t } = useTranslation();
  const entity = useTileEntity();
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const { data: myInvites } = useQuery({ ...meInvitationsQueryOptions(), enabled: false });
  const membership = findMembership(myMemberships?.results ?? [], entity.id);
  if (myInvites?.results.some((invite) => invite.entity.id === entity.id)) return <Badge variant="secondary">{t('c:pending')}</Badge>;
  if (membership) return <JoinedButton channel={entity} role={membership.role} redirectPath={null} />;
  return fallback;
}

interface ChannelTileMemberCountProps {
  /** Counts only this role's members (default: all members). */
  countRole?: EntityRole;
}

export function ChannelTileMemberCount({ countRole }: ChannelTileMemberCountProps) {
  const { t, i18n } = useTranslation();
  const entity = useTileEntity();
  const membership = entity.included?.counts?.membership;
  if (!membership) return null;
  const memberCount = countRole ? (membership[countRole] ?? 0) : membership.total;

  return (
    // As tall as the joined button beside it: a tile without that button keeps its height
    <span className="text-muted-foreground ms-auto inline-flex min-h-9 items-center gap-2 text-xs whitespace-nowrap sm:text-sm">
      <TileCount icon={UsersIcon} count={memberCount} resource={t(`c:${countRole ?? 'member'}`, { count: memberCount })} />
      {isUnpublishedDraft(entity) && !!membership.pending && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            {formatCount(membership.pending)} {lowercaseLabel(t('c:pending'), i18n.language)}
          </span>
        </>
      )}
    </span>
  );
}

/** A banner-less tile: one linked row holding `children`. */
export function ChannelTileRow({ children }: { children?: ReactNode }) {
  return (
    <TileLink className="hover:bg-hover flex w-full items-center gap-3 p-3 transition-colors sm:p-6">{children ?? <ChannelTileHeading />}</TileLink>
  );
}

/** Banner overlay linking to the parent channel. */
export function ChannelTileParentChip({ parent }: { parent: EnrichedChannel | null | undefined }) {
  const { t } = useTranslation();
  if (!parent) return null;
  return (
    <Link
      {...getChannelRoute(parent)}
      {...pageTopHashNav}
      draggable={false}
      className="focus-effect bg-background/60 link-reveal absolute top-2 right-2 max-w-40 truncate rounded px-1.5 py-0.5 text-xs backdrop-blur-xs"
    >
      {t('c:in_channel', { name: parent.name })}
    </Link>
  );
}
