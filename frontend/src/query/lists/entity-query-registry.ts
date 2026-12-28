// review:unreviewed

import { type EntityType, hierarchy, type ProductEntityType, type SeqRange } from 'shared';
import { pageSizeCap } from 'shared/api-constants';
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

/** Fetches one sequence range of the organization. */
type RangeFetch = (request: {
  organizationId: string;
  /** Narrows the read to the channel's subtree, as a channel export reads it; a sync read never narrows. */
  channelId?: string;
  query: SeqRange & { maxPageSize: number };
}) => Promise<{ results: RowBase[]; totalSize: number }>;

/** Lets stream and cache code look up keys by entity type without importing the entity modules. */
const entityQueryKeysRegistry = new Map<EntityType, EntityKeys>();
const rangeFetchRegistry = new Map<EntityType, RangeFetch>();
const equalityFilterKeysRegistry = new Map<EntityType, readonly string[]>();

/** Canonical list data must use `home` or `all` keys: live sync placement and channel observation derive from their shape. */
export function registerEntityQueryKeys<TKeys extends EntityKeys>(
  keys: TKeys,
  ...[rangeFetch]: TKeys['all'][0] extends ProductEntityType ? [RangeFetch] : [RangeFetch?]
): void {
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

export const getRegisteredProductEntityTypes = (): ProductEntityType[] => getRegisteredEntityTypes().filter(hierarchy.isProduct);

/** Undefined when the entity type does not support range fetching. */
export const getEntityRangeFetch = (entityType: ProductEntityType): RangeFetch | undefined => rangeFetchRegistry.get(entityType);

/** Filter keys a row matches by an equal same-named field: a new row skips only a list that sets another value. */
export function registerEqualityFilterKeys(entityType: EntityType, filterKeys: readonly string[]): void {
  equalityFilterKeysRegistry.set(entityType, filterKeys);
}

/** Undefined when the entity type declared no equality filter keys: every filtered list refetches on a new row. */
export const getEqualityFilterKeys = (entityType: ProductEntityType): readonly string[] | undefined => equalityFilterKeysRegistry.get(entityType);
