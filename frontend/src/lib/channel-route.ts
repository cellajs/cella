// review:reviewed by:flipvanhaaren (2026-12-12, 9a46b0a3)

import type { LinkComponentProps } from '@tanstack/react-router';
import { type ChannelEntityType, hierarchy } from 'shared';
import type { NotificationLinkSearch } from 'shared/notification-link';
import { asRecord } from 'shared/utils/as-record';
import { getChannelModule, getProductDeepLink, getProductModule } from '~/lib/entity-modules';
import type { EnrichedChannel } from '~/modules/entities/types';
import { findInCache } from '~/query/lists/find-in-list-cache';
import { channelRouteConfig, embeddedChannelRouteConfig } from '~/routes-config.app';

/** A static map: the router types `to` from each literal `path`, which a runtime registry would widen to `string`. */
export interface ChannelRouteEntry {
  /**
   * The tabbed layout route: its `beforeLoad` picks the tab from the channel's stored arrangement.
   * Its params are `$tenantId`, `$organizationSlug` and, below the organization, the channel's own `$slug`.
   */
  path: string;
}

/** Scrolls a forward navigation to the page header (`id="pt"`); back and forward keep their cached scroll. */
export const pageTopHashNav: { hash: string; hashScrollIntoView: ScrollIntoViewOptions } = {
  hash: 'pt',
  hashScrollIntoView: { block: 'start', behavior: 'instant' },
};

export interface EntityRoute {
  to: LinkComponentProps['to'];
  params: LinkComponentProps['params'];
  search: LinkComponentProps['search'];
}

/** A channel's route with its params and search still readable; `EntityRoute` is what a `Link` takes. */
export interface ChannelRoute {
  to: EntityRoute['to'];
  params: Record<string, string>;
  search: Record<string, string>;
}

export const getChannelRoute = (item: EnrichedChannel): EntityRoute => resolveChannelRoute(item);

/** The params of the entity's page, typed for links to its tabs; `EntityRoute` widens them. */
export const getChannelRouteParams = (item: EnrichedChannel): Record<string, string> => resolveChannelRoute(item).params;

/** A slug param takes a slug, or an id that the route's `beforeLoad` rewrites to the slug. */
function buildChannelRoute(entityType: ChannelEntityType, tenantId: string, organizationSlug: string, slug: string): ChannelRoute {
  return {
    to: channelRouteConfig[entityType].path,
    params: entityType === 'organization' ? { tenantId, organizationSlug: slug } : { tenantId, organizationSlug, slug },
    search: {},
  };
}

/** A row the cache has not enriched links by its organization's id; an organization row is its own organization. */
function resolveChannelRoute({ entityType, tenantId, slug, organizationId, organizationSlug }: EnrichedChannel): ChannelRoute {
  return buildChannelRoute(entityType, tenantId, organizationSlug ?? organizationId ?? slug, slug);
}

/** @public */
export const getNearestAncestorRoute = (channel: EnrichedChannel & { organizationId: string }): EntityRoute => {
  const { entityType, tenantId, organizationId } = channel;
  const [nearest] = hierarchy.resolveNonNullAncestors(entityType, asRecord(channel));
  return getChannelPageRoute({ tenantId, organizationId, channelType: nearest.type, channelId: nearest.id });
};

/** An inbox row's `contextId` is null when the subject has no grouping context. */
export interface ProductLocation extends Omit<NotificationLinkSearch, 'nid' | 'contextId'> {
  contextId?: string | null;
}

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
    (location.productType && getProductModule(location.productType)?.pageRoute?.(location)) ||
    getChannelModule(location.channelType)?.productRoute?.(location) ||
    getChannelPageRoute(location);
  return { ...route, search: { ...route.search, ...getSubjectSearch(location) } };
}

export function getChannelPageRoute({ tenantId, organizationId, channelType, channelId }: ProductLocation): ChannelRoute {
  const channel = findInCache<EnrichedChannel>(channelType, channelId);
  if (channel) return resolveChannelRoute(channel);
  return buildChannelRoute(channelType, tenantId, organizationId, channelId);
}

/** The params of the channel's own page, filled with ids, on its embedded path. */
export function getEmbeddedChannelRoute({ tenantId, organizationId, channelType, channelId }: ProductLocation): EntityRoute {
  const entries: Partial<Record<ChannelEntityType, (typeof embeddedChannelRouteConfig)[keyof typeof embeddedChannelRouteConfig]>> =
    embeddedChannelRouteConfig;
  const own = entries[channelType];
  const page = own
    ? buildChannelRoute(channelType, tenantId, organizationId, channelId)
    : buildChannelRoute('organization', tenantId, organizationId, organizationId);
  return { ...page, to: (own ?? embeddedChannelRouteConfig.organization).path };
}
