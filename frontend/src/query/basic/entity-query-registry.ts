import { type EntityType, isProduct, type ProductEntityType, type SeqRange } from 'shared';
import { pageSizeCap } from 'shared/sync-pace';
import { asRecord } from 'shared/utils/as-record';
import type { PageRequest } from '~/query/basic/fetch-all-pages';
import type { ItemData } from '~/query/basic/types';

/** Minimal query keys interface needed by stream handlers. */
export interface EntityQueryKeys {
  list: {
    base: readonly unknown[];
    org: (organizationId: string) => readonly unknown[];
    home: (organizationId: string, homeChannelId?: string) => readonly unknown[];
  };
  detail: { base: readonly unknown[]; byId: (id: string) => readonly unknown[] };
}

/** The rows a range fetch asks for: an answer of exactly this many may truncate the range. */
export const syncChunkSize = pageSizeCap;

export type { SeqRange };

/** The org sequence position a product row carries, which `ItemData` does not type. */
export function seqOf(row: ItemData): number | undefined {
  const { seq } = asRecord(row);
  return typeof seq === 'number' ? seq : undefined;
}

/** The first row a range read answered outside its range: a server that ignored the range answers an ordinary page, with no tombstones. */
export function rowOutsideRange(rows: ItemData[], { afterSeq, untilSeq }: SeqRange): ItemData | undefined {
  return rows.find((row) => {
    const seq = seqOf(row);
    return seq !== undefined && (seq <= afterSeq || seq > untilSeq);
  });
}

/**
 * Fetches one sequence range for catchup, optionally narrowed to a subtree. `query` holds the range and the chunk size,
 * ready to spread into the product's list request.
 */
type RangeFetch = (request: {
  organizationId: string;
  tenantId: string;
  channelId?: string;
  query: SeqRange & { maxPageSize: number };
  /** The `rangeKey` of the change frame that announced the range, for the list request's `x-range-key` header. */
  rangeKey?: string;
}) => Promise<{ results: ItemData[]; totalSize: number }>;

/**
 * Fetches one page of the product's plain list in a scope, optionally narrowed to a subtree, in an order that holds from
 * page to page. It answers rows a range read cannot reach, such as a row whose sequence position is not stamped yet. Its
 * `totalSize` must be an exact count (`exactTotal` where a list may report a counter): a reader decides by it whether
 * it read every row.
 */
type ListFetch = (request: {
  organizationId: string;
  tenantId: string;
  channelId?: string;
  query: PageRequest;
}) => Promise<{ results: ItemData[]; totalSize: number; nextPageToken?: string }>;

/** Registry decoupling entity modules from stream handlers: modules register keys at load time, stream/cache code looks them up by entityType. */
const entityQueryKeysRegistry = new Map<EntityType, EntityQueryKeys>();
const rangeFetchRegistry = new Map<EntityType, RangeFetch>();
const listFetchRegistry = new Map<EntityType, ListFetch>();
const equalityFilterKeysRegistry = new Map<EntityType, readonly string[]>();

const sentinelOrg = '__org__';
const sentinelHome = '__home__';
const sentinelId = '__id__';

/** Validates key builders against the list and detail shapes live routing requires, so a malformed custom key fails at startup and not during sync. */
function assertKeyContract(entityType: EntityType, keys: EntityQueryKeys): void {
  const carries = (key: readonly unknown[], id: string) =>
    key.some((segment) => segment === id || (segment != null && typeof segment === 'object' && Object.values(segment).includes(id)));
  const fail = (builder: string, requirement: string): never => {
    throw new Error(
      `registerEntityQueryKeys(${entityType}): ${builder} must ${requirement} (createEntityKeys contract - see cella/docs/SYNC_ENGINE.md)`,
    );
  };

  const home = keys.list.home(sentinelOrg, sentinelHome);
  if (home[0] !== entityType || home[1] !== 'list') fail('list.home(...)', `start with [${entityType}, 'list']`);
  if (!carries(home, sentinelOrg) || !carries(home, sentinelHome)) fail('list.home(...)', 'carry the org and home-channel ids');

  const org = keys.list.org(sentinelOrg);
  if (org[0] !== entityType || org[1] !== 'list') fail('list.org(...)', `start with [${entityType}, 'list']`);
  if (!carries(org, sentinelOrg)) fail('list.org(...)', 'carry the org id');

  const detail = keys.detail.byId(sentinelId);
  if (detail[0] !== entityType) fail('detail.byId(...)', `start with [${entityType}]`);
  if (!carries(detail, sentinelId)) fail('detail.byId(...)', 'carry the entity id');
}

/** Canonical list data must use home keys, because live sync placement and channel observation derive from that shape; hand-written keys fail validation. */
export function registerEntityQueryKeys(entityType: EntityType, keys: EntityQueryKeys, rangeFetch?: RangeFetch, listFetch?: ListFetch): void {
  assertKeyContract(entityType, keys);
  entityQueryKeysRegistry.set(entityType, keys);
  if (rangeFetch) rangeFetchRegistry.set(entityType, rangeFetch);
  if (listFetch) listFetchRegistry.set(entityType, listFetch);
}

/** Throws if the entity type was not registered. All types must register before stream/cache code runs. */
export function getEntityQueryKeys(entityType: EntityType): EntityQueryKeys {
  const keys = entityQueryKeysRegistry.get(entityType);
  if (!keys) throw new Error(`No query keys registered for entity type: ${entityType}`);
  return keys;
}

/** The one guard for an entity type read back from a cache key or a stored record: true when a module registered its keys. */
export function hasEntityQueryKeys(entityType: unknown): entityType is EntityType {
  const registered: ReadonlyMap<unknown, EntityQueryKeys> = entityQueryKeysRegistry;
  return registered.has(entityType);
}

export const getRegisteredEntityTypes = (): EntityType[] => Array.from(entityQueryKeysRegistry.keys());

export const getRegisteredProductEntityTypes = (): ProductEntityType[] => getRegisteredEntityTypes().filter(isProduct);

/** Undefined when the entity type does not support range fetching. */
export const getEntityRangeFetch = (entityType: ProductEntityType): RangeFetch | undefined => rangeFetchRegistry.get(entityType);

/** Undefined when the entity type registers no plain list read; a reader of every row then cannot tell it read them all. */
export const getEntityListFetch = (entityType: ProductEntityType): ListFetch | undefined => listFetchRegistry.get(entityType);

/**
 * Declares list filter keys a row matches only when its field of the same name equals the filter value, as `itemId` on a `{ itemId }`
 * list: a new row skips a filtered list that sets one of them to another value, and a list that sets none still refetches.
 */
export function registerEqualityFilterKeys(entityType: EntityType, filterKeys: readonly string[]): void {
  equalityFilterKeysRegistry.set(entityType, filterKeys);
}

/** Undefined when the entity type declared no equality filter keys: every filtered list refetches on a new row. */
export const getEqualityFilterKeys = (entityType: ProductEntityType): readonly string[] | undefined => equalityFilterKeysRegistry.get(entityType);
