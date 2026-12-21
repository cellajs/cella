// review:unreviewed

import { type EntityType, isProduct, type ProductEntityType, type SeqRange } from 'shared';
import { pageSizeCap } from 'shared/sync/sync-pace';
import { asRecord } from 'shared/utils/as-record';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import type { RowBase } from '~/query/lists/types';

/** Page size for sync range fetches; a response of exactly this length may be truncated. */
export const rangeChunkSize = pageSizeCap;

export type { SeqRange };

/** Returns the org sequence number on a product row (`RowBase` does not type `seq`). */
export function seqOf(row: RowBase): number | undefined {
  const { seq } = asRecord(row);
  return typeof seq === 'number' ? seq : undefined;
}

/** Returns any row outside `(afterSeq, untilSeq]`, indicating the server returned an unsequenced page without tombstones. */
export function rowOutsideRange(rows: RowBase[], { afterSeq, untilSeq }: SeqRange): RowBase | undefined {
  return rows.find((row) => {
    const seq = seqOf(row);
    return seq !== undefined && (seq <= afterSeq || seq > untilSeq);
  });
}

/** Fetches one sequence range of the organization. */
type RangeFetch = (request: {
  organizationId: string;
  tenantId: string;
  /** Narrows the read to the channel's subtree, as a channel export reads it; a sync read never narrows. */
  channelId?: string;
  query: SeqRange & { maxPageSize: number };
}) => Promise<{ results: RowBase[]; totalSize: number }>;

/** Lets stream and cache code look up keys by entity type without importing the entity modules. */
const entityQueryKeysRegistry = new Map<EntityType, EntityKeys>();
const rangeFetchRegistry = new Map<EntityType, RangeFetch>();
const equalityFilterKeysRegistry = new Map<EntityType, readonly string[]>();

const sentinelOrg = '__org__';
const sentinelHome = '__home__';
const sentinelId = '__id__';

/** A malformed custom key fails at startup, not during sync. */
function validateKeyContract(keys: EntityKeys): void {
  const [entityType] = keys.all;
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

/** Canonical list data must use home keys: live sync placement and channel observation derive from their shape. */
export function registerEntityQueryKeys<TKeys extends EntityKeys>(
  keys: TKeys,
  ...[rangeFetch]: TKeys['all'][0] extends ProductEntityType ? [RangeFetch] : [RangeFetch?]
): void {
  validateKeyContract(keys);
  const [entityType] = keys.all;
  entityQueryKeysRegistry.set(entityType, keys);
  if (rangeFetch) rangeFetchRegistry.set(entityType, rangeFetch);
}

/** Every type must register before stream or cache code runs. */
export function getEntityQueryKeys(entityType: EntityType): EntityKeys {
  const keys = entityQueryKeysRegistry.get(entityType);
  if (!keys) throw new Error(`No query keys registered for entity type: ${entityType}`);
  return keys;
}

/** The one guard for an entity type read back from a cache key or a stored entry. */
export function hasEntityQueryKeys(entityType: unknown): entityType is EntityType {
  const registered: ReadonlyMap<unknown, EntityKeys> = entityQueryKeysRegistry;
  return registered.has(entityType);
}

export const getRegisteredEntityTypes = (): EntityType[] => Array.from(entityQueryKeysRegistry.keys());

export const getRegisteredProductEntityTypes = (): ProductEntityType[] => getRegisteredEntityTypes().filter(isProduct);

/** Undefined when the entity type does not support range fetching. */
export const getEntityRangeFetch = (entityType: ProductEntityType): RangeFetch | undefined => rangeFetchRegistry.get(entityType);

/** Filter keys a row matches by an equal same-named field: a new row skips only a list that sets another value. */
export function registerEqualityFilterKeys(entityType: EntityType, filterKeys: readonly string[]): void {
  equalityFilterKeysRegistry.set(entityType, filterKeys);
}

/** Undefined when the entity type declared no equality filter keys: every filtered list refetches on a new row. */
export const getEqualityFilterKeys = (entityType: ProductEntityType): readonly string[] | undefined => equalityFilterKeysRegistry.get(entityType);
