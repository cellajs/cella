// review:unreviewed

import type { Query } from '@tanstack/react-query';
import { type ChannelEntityType, hierarchy } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { getRegisteredEntityTypes } from '~/query/lists/entity-query-registry';
import { isPagedList } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';

/** Keeps the subscriber from reacting to its own cache writes. */
let isEnriching = false;

export function initChannelEnrichment(): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || isEnriching) return;
    // Only these two write data; fetch starts, invalidations, and failures keep existing enrichment.
    if (event.action.type !== 'success' && event.action.type !== 'setState') return;

    const entityType = event.query.queryKey[0];
    const kind = event.query.queryKey[1];
    if (typeof entityType === 'string' && hierarchy.isChannel(entityType) && (kind === 'list' || kind === 'detail')) enrichAfterWrite(entityType);
  });
}

/** An organization's write may change the slug of every channel type below it; another type's write brings its own rows. */
function enrichAfterWrite(entityType: ChannelEntityType) {
  const types =
    entityType === 'organization'
      ? getRegisteredEntityTypes()
          .filter(hierarchy.isChannel)
          .filter((type) => type !== 'organization')
      : [entityType];

  const slugs = readOrganizationSlugs();
  for (const type of types) enrichEntityType(type, slugs);
}

/** organizationId -> slug */
type OrganizationSlugs = Map<string, string>;

function readOrganizationSlugs(): OrganizationSlugs {
  const slugs: OrganizationSlugs = new Map();
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['organization', 'list'] })) {
    const data = query.state.data;
    if (!isPagedList(data)) continue;
    for (const page of data.pages) {
      for (const item of page.results) {
        if (isRecord(item) && typeof item.id === 'string' && typeof item.slug === 'string') slugs.set(item.id, item.slug);
      }
    }
  }
  return slugs;
}

function enrichEntityType(entityType: ChannelEntityType, slugs: OrganizationSlugs) {
  const cache = queryClient.getQueryCache();

  for (const query of cache.findAll({ queryKey: [entityType, 'list'] })) {
    const data = query.state.data;
    if (!isPagedList(data)) continue;
    const enriched = enrichListData(data, slugs);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }

  for (const query of cache.findAll({ queryKey: [entityType, 'detail'] })) {
    const data = query.state.data;
    if (!data) continue;
    const enriched = enrichWithOrganizationSlug(data, slugs);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }
}

interface EnrichableListData {
  pages: { results: unknown[] }[];
}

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

/** A row whose organization no list holds carries no slug: its link takes the id, which `resolveChannelBySlug` rewrites to the slug. */
function enrichWithOrganizationSlug(item: unknown, slugs: OrganizationSlugs): unknown {
  if (!isRecord(item) || typeof item.organizationId !== 'string') return item;
  const organizationSlug = slugs.get(item.organizationId);
  return item.organizationSlug === organizationSlug ? item : { ...item, organizationSlug };
}

function setCacheData(queryKey: Query['queryKey'], data: unknown) {
  isEnriching = true;
  try {
    writeKeepingInvalidated(queryKey, () => data);
  } finally {
    isEnriching = false;
  }
}
