// review:unreviewed

import type { Query } from '@tanstack/react-query';
import { type ChannelEntityType, isChannel } from 'shared';
import { writeKeepingMark } from '~/query/lists/cache-mutations';
import { getRegisteredEntityTypes } from '~/query/lists/entity-query-registry';
import { isPagedList } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';

/** A cached row of a channel below the organization. */
interface EnrichableChannel {
  id: string;
  organizationId: string;
  organizationSlug?: string;
}

interface EnrichableListData {
  pages: { results: EnrichableChannel[] }[];
}

/** organizationId -> slug */
type OrganizationSlugs = Map<string, string>;

/** A row whose organization no list holds carries no slug: its link takes the id, which `rewriteUrlToSlug` corrects. */
function enrichWithOrganizationSlug(item: EnrichableChannel, slugs: OrganizationSlugs): EnrichableChannel {
  const organizationSlug = slugs.get(item.organizationId);
  return item.organizationSlug === organizationSlug ? item : { ...item, organizationSlug };
}

/** Keeps the subscriber from reacting to its own cache writes. */
let isEnriching = false;

function enrichListData(data: EnrichableListData, slugs: OrganizationSlugs): EnrichableListData {
  let dataChanged = false;

  const newPages = data.pages.map((page) => {
    let pageChanged = false;
    const results = page.results.map((item) => {
      const enriched = enrichWithOrganizationSlug(item, slugs);
      if (enriched !== item) pageChanged = true;
      return enriched;
    });

    if (!pageChanged) return page;
    dataChanged = true;
    return { ...page, results };
  });

  return dataChanged ? { ...data, pages: newPages } : data;
}

function readOrganizationSlugs(): OrganizationSlugs {
  const slugs: OrganizationSlugs = new Map();
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['organization', 'list'] })) {
    const data = query.state.data;
    if (!isPagedList<{ id: string; slug: string }>(data)) continue;
    for (const page of data.pages) {
      for (const item of page.results) slugs.set(item.id, item.slug);
    }
  }
  return slugs;
}

function setCacheData(queryKey: Query['queryKey'], data: unknown) {
  isEnriching = true;
  try {
    writeKeepingMark(queryKey, () => data);
  } finally {
    isEnriching = false;
  }
}

function enrichEntityType(entityType: ChannelEntityType, slugs: OrganizationSlugs) {
  const cache = queryClient.getQueryCache();

  for (const query of cache.findAll({ queryKey: [entityType, 'list'] })) {
    const data = query.state.data;
    if (!isPagedList<EnrichableChannel>(data)) continue;
    const enriched = enrichListData(data, slugs);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }

  for (const query of cache.findAll({ queryKey: [entityType, 'detail'] })) {
    const data = query.state.data as EnrichableChannel | undefined;
    if (!data) continue;
    const enriched = enrichWithOrganizationSlug(data, slugs);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }
}

/** An organization's write may change the slug of every channel type below it; another type's write brings its own rows. */
function enrichAfterWrite(entityType: ChannelEntityType) {
  const types =
    entityType === 'organization'
      ? getRegisteredEntityTypes()
          .filter(isChannel)
          .filter((type) => type !== 'organization')
      : [entityType];

  const slugs = readOrganizationSlugs();
  for (const type of types) enrichEntityType(type, slugs);
}

export function initChannelEnrichment(): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || isEnriching) return;
    // Only these two write data: a fetch start, an invalidation or a failure leaves the rows as enriched.
    if (event.action.type !== 'success' && event.action.type !== 'setState') return;

    const entityType = event.query.queryKey[0];
    const kind = event.query.queryKey[1];
    if (typeof entityType === 'string' && isChannel(entityType) && (kind === 'list' || kind === 'detail')) enrichAfterWrite(entityType);
  });
}
