// review:reviewed by:flipvanhaaren (2026-12-12, 9a46b0a3)

import type { LinkComponentProps } from '@tanstack/react-router';
import { type ChannelEntityType, hierarchy } from 'shared';
import type { ProductLocation } from 'shared/notification-link';
import { type ChannelRoute, getChannelModule, getProductDeepLink, getProductModule } from '~/lib/entity-modules';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { getRouter } from '~/routes/-router-instance';

/** `courseSection` as `course-section`. */
type Kebab<T extends string> = T extends `${infer Head}${infer Rest}`
  ? Rest extends Uncapitalize<Rest>
    ? `${Uncapitalize<Head>}${Kebab<Rest>}`
    : `${Uncapitalize<Head>}-${Kebab<Rest>}`
  : T;

type ChannelPath<T extends ChannelEntityType> = T extends 'organization'
  ? '/@{$organizationSlug}/organization'
  : `/@{$organizationSlug}/${Kebab<T>}/$slug`;

/** What a `Link` takes: a `ChannelRoute` whose params and search can no longer be read. */
export interface EntityRoute {
  to: LinkComponentProps['to'];
  params: LinkComponentProps['params'];
  search: LinkComponentProps['search'];
}

export const getChannelRoute = (item: EnrichedChannel): EntityRoute => resolveChannelRoute(item);

/** A row the cache has not enriched links by its organization's id; an organization row is its own organization. */
function resolveChannelRoute({ entityType, slug, organizationId, organizationSlug }: EnrichedChannel): ChannelRoute {
  return buildChannelRoute(entityType, organizationSlug ?? organizationId ?? slug, slug);
}

/** A slug param takes a slug, or an id that the route's `beforeLoad` rewrites to the slug. */
function buildChannelRoute(entityType: ChannelEntityType, organizationSlug: string, slug: string): ChannelRoute {
  return {
    to: getChannelPath(entityType),
    params: entityType === 'organization' ? { organizationSlug: slug } : { organizationSlug, slug },
    search: {},
  };
}

/** The params of the entity's page, typed for links to its tabs; `EntityRoute` widens them. */
export const getChannelRouteParams = (item: EnrichedChannel): Record<string, string> => resolveChannelRoute(item).params;

type ChannelLocation = Pick<ProductLocation, 'organizationId' | 'channelType' | 'channelId'>;

const isRoutePath = (path: string): path is NonNullable<EntityRoute['to']> => path in getRouter().routesByPath;

/** The channel's page under `/embed`, which an LTI platform shows in its frame; the organization's for a channel type without one. */
export function getEmbeddedChannelRoute({ organizationId, channelType, channelId }: ChannelLocation): EntityRoute {
  const ownPath = `/embed${getChannelPath(channelType)}`;
  if (isRoutePath(ownPath)) return { ...buildChannelRoute(channelType, organizationId, channelId), to: ownPath };
  return { ...buildChannelRoute('organization', organizationId, organizationId), to: '/embed/@{$organizationSlug}/organization' };
}

/**
 * A channel type's page: the tabbed layout route, whose `beforeLoad` picks the tab from the channel's stored arrangement.
 * A channel type without its route file is a type error in `buildChannelRoute`: the router's `to` takes only paths it has.
 * @public
 */
export function getChannelPath<T extends ChannelEntityType>(channelType: T): ChannelPath<T> {
  const kebabType = channelType.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const path = channelType === 'organization' ? '/@{$organizationSlug}/organization' : `/@{$organizationSlug}/${kebabType}/$slug`;
  // Cast: the type spells the same path from the literal, which a string built at runtime loses.
  return path as ChannelPath<T>;
}

/** Only a route from the product's own `pageRoute` has a `hash`. */
export function getProductRoute(location: ProductLocation): EntityRoute & { hash?: string } {
  const route =
    (location.productType && getProductModule(location.productType)?.pageRoute?.(location)) ||
    getChannelModule(location.channelType)?.productRoute?.(location) ||
    getChannelPageRoute(location);
  return { ...route, search: { ...route.search, ...getSubjectSearch(location) } };
}

/** Sets `param` and `hostParam`: the router strips a search param the target route's `validateSearch` leaves out. */
function getSubjectSearch({ productType, subjectId, threadId }: ProductLocation): Record<string, string> {
  if (!productType || !subjectId) return {};

  const { param, hostParam } = getProductDeepLink(productType);
  // A notification's thread defaults to its subject: a `threadId` equal to `subjectId` identifies no host.
  const threadToOpen = threadId && threadId !== subjectId ? threadId : undefined;
  return { ...(param ? { [param]: subjectId } : {}), ...(hostParam && threadToOpen ? { [hostParam]: threadToOpen } : {}) };
}

/** @public */
export function getNearestAncestorRoute(channel: EnrichedChannel & { organizationId: string }): EntityRoute {
  const { entityType, organizationId } = channel;
  const [nearest] = hierarchy.resolveNonNullAncestors(entityType, channel);
  return getChannelPageRoute({ organizationId, channelType: nearest.type, channelId: nearest.id });
}

export function getChannelPageRoute({ organizationId, channelType, channelId }: ChannelLocation): ChannelRoute {
  const channel = findInCache<EnrichedChannel>(channelType, channelId);
  if (channel) return resolveChannelRoute(channel);
  return buildChannelRoute(channelType, organizationId, channelId);
}

/**
 * A route `head` reads the name from the query cache, which a rename updates.
 * @param id - Absent in the `head` of a route whose own `beforeLoad` threw: the router calls it with the context that route never returned.
 */
export const cachedChannelName = (entityType: ChannelEntityType, id: string | undefined): string | undefined =>
  id === undefined ? undefined : findInCache<EnrichedChannel>(entityType, id)?.name;

/** Scrolls a forward navigation to the page header (`id="pt"`); back and forward keep their cached scroll. */
export const pageTopHashNav: { hash: string; hashScrollIntoView: ScrollIntoViewOptions } = {
  hash: 'pt',
  hashScrollIntoView: { block: 'start', behavior: 'instant' },
};
