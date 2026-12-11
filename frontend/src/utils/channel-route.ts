// review status:unreviewed

import type { LinkComponentProps } from '@tanstack/react-router';
import { type ChannelEntityType, hierarchy, typedEntries } from 'shared';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { asRecord } from 'shared/utils/as-record';
import { getChannelProductRoute, getProductDeepLink, getProductPageRoute } from '~/lib/entity-modules';
import type { AncestorSlugs, EnrichedChannel } from '~/modules/entities/types';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { channelRouteConfig, embeddedChannelRouteConfig } from '~/routes-config.app';

/** A static map: the router types `to` from each literal `path`, which a runtime registry would widen to `string`. */
export type ChannelRouteEntry = {
  /** The tabbed layout route: its `beforeLoad` picks the tab from the channel's stored arrangement. */
  path: string;
  /** Route param this entity's slug fills, on its own routes and on its descendants' routes. */
  paramName: string;
};

/** Scrolls a forward navigation to the page header (`id="pt"`); back and forward keep their cached scroll. */
export const pageTopHashNav: { hash: string; hashScrollIntoView: ScrollIntoViewOptions } = {
  hash: 'pt',
  hashScrollIntoView: { block: 'start', behavior: 'instant' },
};

export type EntityRoute = { to: LinkComponentProps['to']; params: LinkComponentProps['params']; search: LinkComponentProps['search'] };

/** A channel's route with its params and search still readable; `EntityRoute` is what a `Link` takes. */
export type ChannelRoute = { to: EntityRoute['to']; params: Record<string, string>; search: Record<string, string> };

export const getChannelRoute = (item: EnrichedChannel): EntityRoute => resolveChannelRoute(item);

/** The params of the entity's page, typed for links to its tabs; `EntityRoute` widens them. */
export const getChannelRouteParams = (item: EnrichedChannel): Record<string, string> => resolveChannelRoute(item).params;

/** A slug param takes a slug, or an id that the route's `beforeLoad` rewrites to the slug. */
function buildChannelRoute(entityType: ChannelEntityType, tenantId: string, ancestorSlugs: AncestorSlugs, slug: string): ChannelRoute {
  const params: Record<string, string> = { tenantId };
  for (const [type, ancestorSlug] of typedEntries(ancestorSlugs)) {
    if (ancestorSlug) params[channelRouteConfig[type].paramName] = ancestorSlug;
  }
  const config = channelRouteConfig[entityType];
  params[config.paramName] = slug;
  return { to: config.path, params, search: {} };
}

function resolveChannelRoute(item: EnrichedChannel): ChannelRoute {
  const { entityType, slug, tenantId, ancestorSlugs = {} } = item;
  const slugs: AncestorSlugs = {};
  for (const { type, id } of hierarchy.resolveNonNullAncestors(entityType, asRecord(item))) slugs[type] = ancestorSlugs[type] ?? id;
  return buildChannelRoute(entityType, tenantId, slugs, slug);
}

/** @public */
export const getCreatedChannelRoute = (
  entityType: ChannelEntityType,
  channel: { tenantId: string; organizationId: string; slug: string },
): EntityRoute => buildChannelRoute(entityType, channel.tenantId, { organization: channel.organizationId }, channel.slug);

/** @public */
export const getNearestAncestorRoute = (
  entityType: ChannelEntityType,
  channel: { tenantId: string; organizationId: string } & Record<string, unknown>,
): EntityRoute => {
  const { tenantId, organizationId } = channel;
  const [nearest] = hierarchy.resolveNonNullAncestors(entityType, channel);
  return buildChannelRoute(nearest?.type ?? 'organization', tenantId, { organization: organizationId }, nearest?.id ?? organizationId);
};

/** An inbox row's `contextId` is null when the subject has no grouping context. */
export type ProductLocation = Omit<NotificationLinkSearch, 'nid' | 'contextId'> & { contextId?: string | null };

/** Sets `param` and `hostParam`: the router strips a search param the target route's `validateSearch` leaves out. */
function getSubjectSearch({ productType, subjectId, contextId }: ProductLocation): Record<string, string> {
  if (!productType || !subjectId) return {};

  const { param, hostParam } = getProductDeepLink(productType);
  // A notification's context defaults to its subject: a `contextId` equal to `subjectId` names no host.
  const hostId = contextId && contextId !== subjectId ? contextId : undefined;
  return { ...(param ? { [param]: subjectId } : {}), ...(hostParam && hostId ? { [hostParam]: hostId } : {}) };
}

/** Only a route from the product's own `pageRoute` has a `hash`. */
export function getProductRoute(location: ProductLocation): EntityRoute & { hash?: string } {
  const route =
    (location.productType && getProductPageRoute(location.productType)?.(location)) ||
    getChannelProductRoute(location.channelType)?.(location) ||
    getChannelPageRoute(location);
  return { ...route, search: { ...route.search, ...getSubjectSearch(location) } };
}

export function getChannelPageRoute({ tenantId, organizationId, channelType, channelId }: ProductLocation): ChannelRoute {
  const channel = findInCache<EnrichedChannel>(channelType, channelId);
  if (channel) return resolveChannelRoute(channel);
  return buildChannelRoute(channelType, tenantId, { organization: organizationId }, channelId);
}

/** Ids fill the params, which the route's `beforeLoad` rewrites to slugs. */
export function getEmbeddedChannelRoute({ tenantId, organizationId, channelType, channelId }: ProductLocation): EntityRoute {
  const entries: Partial<Record<ChannelEntityType, (typeof embeddedChannelRouteConfig)[keyof typeof embeddedChannelRouteConfig]>> =
    embeddedChannelRouteConfig;
  const own = entries[channelType];
  const { path, paramName } = own ?? embeddedChannelRouteConfig.organization;
  const params: Record<string, string> = { tenantId, [channelRouteConfig.organization.paramName]: organizationId };
  params[paramName] = own ? channelId : organizationId;
  return { to: path, params, search: {} };
}
