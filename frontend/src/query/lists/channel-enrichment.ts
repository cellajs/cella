import type { Query } from '@tanstack/react-query';
import { type ChannelEntityType, hierarchy, isChannel } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import type { AncestorSlugs, ChannelEnrichment } from '~/modules/entities/types';
import { writeKeepingMark } from '~/query/lists/cache-mutations';
import { getRegisteredEntityTypes } from '~/query/lists/entity-query-registry';
import { isInfiniteQueryData } from '~/query/lists/list-data';
import { queryClient } from '~/query/query-client';
import { objectKeys } from '~/utils/object-keys';

/** A cached channel row, in a list page or a detail, as the enrichers read and write it. */
type EnrichableChannel = { id: string; slug: string } & ChannelEnrichment;

interface EnrichableListData {
  pages: { results: EnrichableChannel[] }[];
}

/** entityType -> entityId -> slug */
type SlugIndex = Map<ChannelEntityType, Map<string, string>>;

function hasAncestorSlugsChanged(a: AncestorSlugs | null, b: AncestorSlugs | null): boolean {
  if (!a && !b) return false;
  if (!a || !b) return true;
  const aKeys = objectKeys(a);
  if (aKeys.length !== Object.keys(b).length) return true;
  return aKeys.some((type) => a[type] !== b[type]);
}

/**
 * Reads each ancestor id from the row's id columns, which a channel row always carries, as the permission engine refuses
 * one without them. Reads a pre-built index, falling back to the ancestor id when a slug is not indexed; rewriteUrlToSlug
 * corrects the URL later.
 */
function enrichWithAncestorSlugs(item: EnrichableChannel, entityType: ChannelEntityType, slugIndex: SlugIndex): EnrichableChannel {
  const ancestors = hierarchy.resolveNonNullAncestors(entityType, asRecord(item));
  if (ancestors.length === 0) return item;

  const slugs: AncestorSlugs = {};
  for (const { type, id } of ancestors) slugs[type] = slugIndex.get(type)?.get(id) ?? id;

  if (!hasAncestorSlugsChanged(item.ancestorSlugs ?? null, slugs)) return item;

  return { ...item, ancestorSlugs: slugs };
}

/** Re-entrancy guard: keeps the subscriber from reacting to its own cache writes. */
let isEnriching = false;

const getRegisteredChannelTypes = (): ChannelEntityType[] => getRegisteredEntityTypes().filter(isChannel);

function enrichListData(data: EnrichableListData, entityType: ChannelEntityType, slugIndex: SlugIndex): EnrichableListData {
  let dataChanged = false;

  const newPages = data.pages.map((page) => {
    let pageChanged = false;
    const results = page.results.map((item) => {
      const enriched = enrichWithAncestorSlugs(item, entityType, slugIndex);
      if (enriched !== item) pageChanged = true;
      return enriched;
    });

    if (!pageChanged) return page;
    dataChanged = true;
    return { ...page, results };
  });

  return dataChanged ? { ...data, pages: newPages } : data;
}

function buildSlugMap(entityType: ChannelEntityType): Map<string, string> {
  const slugMap = new Map<string, string>();
  for (const query of queryClient.getQueryCache().findAll({ queryKey: [entityType, 'list'] })) {
    const data = query.state.data;
    if (!isInfiniteQueryData<EnrichableChannel>(data)) continue;
    for (const page of data.pages) {
      for (const item of page.results) slugMap.set(item.id, item.slug);
    }
  }
  return slugMap;
}

/** Sets isEnriching so the cache subscriber ignores this write. */
function setCacheData(queryKey: Query['queryKey'], data: unknown) {
  isEnriching = true;
  try {
    writeKeepingMark(queryKey, () => data);
  } finally {
    isEnriching = false;
  }
}

function enrichEntityType(entityType: ChannelEntityType, slugIndex: SlugIndex) {
  const cache = queryClient.getQueryCache();

  for (const query of cache.findAll({ queryKey: [entityType, 'list'] })) {
    const data = query.state.data;
    if (!isInfiniteQueryData<EnrichableChannel>(data)) continue;
    const enriched = enrichListData(data, entityType, slugIndex);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }

  for (const query of cache.findAll({ queryKey: [entityType, 'detail'] })) {
    const data = query.state.data as EnrichableChannel | undefined;
    if (!data) continue;
    const enriched = enrichWithAncestorSlugs(data, entityType, slugIndex);
    if (enriched !== data) setCacheData(query.queryKey, enriched);
  }
}

/** Indexes every ancestor of this entity type, so enrichWithAncestorSlugs resolves slugs whichever type triggered enrichment. */
function ensureAncestorSlugs(entityType: ChannelEntityType, slugIndex: SlugIndex) {
  for (const ancestor of hierarchy.getOrderedAncestors(entityType)) {
    if (!slugIndex.has(ancestor)) slugIndex.set(ancestor, buildSlugMap(ancestor));
  }
}

/** Enrich one entity type, then the child types that read its slugs as ancestors; one slug index serves them all, since enrichment never changes the ids and slugs it indexes. */
function enrichTypeAndChildren(entityType: ChannelEntityType) {
  const childTypes = getRegisteredChannelTypes().filter((childType) => childType !== entityType && hierarchy.hasAncestor(childType, entityType));

  const slugIndex: SlugIndex = new Map();
  for (const type of [entityType, ...childTypes]) {
    ensureAncestorSlugs(type, slugIndex);
    enrichEntityType(type, slugIndex);
  }
}

export function initChannelEnrichment(): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || isEnriching) return;
    // Only these two write data: a fetch start, an invalidation or a failure leaves the rows as enriched.
    if (event.action.type !== 'success' && event.action.type !== 'setState') return;

    const entityType = event.query.queryKey[0];
    const kind = event.query.queryKey[1];
    if (typeof entityType === 'string' && isChannel(entityType) && (kind === 'list' || kind === 'detail')) enrichTypeAndChildren(entityType);
  });
}
