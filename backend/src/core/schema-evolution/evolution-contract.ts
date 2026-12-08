import type { z } from '@hono/zod-openapi';
import { appConfig, type ChannelEntityType, entityIdColumnKey, hierarchy, type ProductEntityType } from 'shared';
import { normalizeOps, widenedOpsKeyMap } from 'shared/schema-evolution';
import type { ActorContext } from '#/core/context';
import { normalizeBody, normalizeCreateItem, widenBodySchema } from '#/core/schema-evolution/lens-seam';
import { createUpdateItemSchema, createUpdateSchema } from '#/core/schema-evolution/update-schema';
import { isArrayDelta } from '#/core/stx/array-delta';
import { resolveNormalizedUpdateOps, resolveServerUpdateOps } from '#/core/stx/resolve-update';
import { shareColumns } from '#/db/utils/share-columns';
import { filterExistingProductIds } from '#/modules/entities/embedding-queries';
import { type StxBase, stxBaseSchema } from '#/schemas/sync-transaction-schemas';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

type AnyRecord = Record<string, unknown>;

/** A copy of `shape` without `keys`. */
const omitKeys = <S extends object, K extends PropertyKey>(shape: S, keys: readonly K[]): Omit<S, K> => {
  const kept = { ...shape };
  for (const key of keys) Reflect.deleteProperty(kept, key);
  return kept;
};

const shareColumnNames = Object.keys(shareColumns());

/** Refuses at load a body that names a share column: `~share` and `~unshare` alone write them, after their own checks. */
const validateNoShareColumns = (entityType: ProductEntityType, body: string, fields: string[]) => {
  const named = fields.filter((field) => shareColumnNames.includes(field));
  if (named.length) {
    throw new Error(`[evolutionContract] The ${entityType} ${body} names ${named.join(', ')}, which only ~share and ~unshare write. Leave it out.`);
  }
};

/**
 * Refuses at load a body that names the id column of a channel above the type, the organization's included: a move
 * changes the row's place, which a `~move` custom method decides as a create there (`resolvePlacement`).
 */
const validateNoAncestorColumns = (entityType: ChannelEntityType | ProductEntityType, body: string, fields: string[]) => {
  const ancestorColumns: string[] = hierarchy.getOrderedAncestors(entityType).map((ancestor) => entityIdColumnKey(ancestor));
  const named = fields.filter((field) => ancestorColumns.includes(field));
  if (named.length) {
    throw new Error(
      `[evolutionContract] The ${entityType} ${body} names ${named.join(', ')}, which only a ~move custom method writes. Leave it out.`,
    );
  }
};

/** A body key a host type names embedded ids under: its id array `hostColumn`, or `<hostColumn>Id` for a single reference. */
type EmbeddedIdKey = { key: string; embeddedProductType: ProductEntityType };

/** `column` and each older name an expand lens mirror-writes its value to (`normalizeOps`): every twin is filtered. */
const twinNames = (entityType: ProductEntityType, column: string): string[] => {
  const renames = Object.entries(widenedOpsKeyMap(entityType));
  const names = [column];
  for (const name of names) {
    for (const [from, to] of renames) if (to === name && !names.includes(from)) names.push(from);
  }
  return names;
};

const embeddedIdKeys = (entityType: ProductEntityType): EmbeddedIdKey[] =>
  appConfig.productEmbeddings
    .filter(({ hostProductType }) => hostProductType === entityType)
    .flatMap(({ embeddedProductType, hostColumn }) =>
      [hostColumn, `${hostColumn}Id`].flatMap((column) => twinNames(entityType, column)).map((key) => ({ key, embeddedProductType })),
    );

/** The ids a host value adds: a single reference, an id array, or an array delta's `add`. */
const namedIds = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((id) => typeof id === 'string');
  return isArrayDelta(value) ? value.add : [];
};

/** `value` with only the ids of `kept`, in the letter case the database stores; undefined for a single reference not kept. */
const keepIds = (value: unknown, kept: Set<string>): unknown => {
  const keep = (ids: string[]) => ids.map((id) => id.toLowerCase()).filter((id) => kept.has(id));
  if (typeof value === 'string') return keep([value])[0];
  if (Array.isArray(value)) return keep(namedIds(value));
  return isArrayDelta(value) ? { ...value, add: keep(value.add) } : value;
};

/**
 * `items` in the current shape without the embedded ids the writer does not read (`filterExistingProductIds`), one read
 * per key for the batch. An id the `stored` row of an update holds stays. A single reference to an unreadable id is
 * null in a create, and leaves an update's ops, which keeps the stored one.
 */
const keepReadableEmbeddedIds = async <V extends AnyRecord>(ctx: ActorContext, keys: EmbeddedIdKey[], items: V[], stored?: AnyRecord) => {
  let kept = items;
  for (const { key, embeddedProductType } of keys) {
    const ids = kept.flatMap((item) => namedIds(item[key]));
    if (ids.length === 0) continue;
    const held = stored ? namedIds(stored[key]) : [];
    const readable = new Set(await filterExistingProductIds(ctx, { entityType: embeddedProductType, ids, held }));
    kept = kept.map((item) => {
      if (!(key in item)) return item;
      const value = keepIds(item[key], readable);
      if (value !== undefined) return Object.assign({ ...item }, { [key]: value });
      if (!stored) return Object.assign({ ...item }, { [key]: null });
      const omitted = { ...item };
      Reflect.deleteProperty(omitted, key);
      return omitted;
    });
  }
  return kept;
};

/** One registration point per entity type for version-tolerant create and update body schemas. */
export const evolutionContract = {
  product<CS extends z.ZodRawShape, U extends z.ZodRawShape, B extends (keyof CS & string) | (keyof U & string) = never>(
    entityType: ProductEntityType,
    options: {
      createItem: z.ZodObject<CS>;
      updateOps: U;
      /** Block-document fields (BlockNote JSON) whose media references are checked on create and update. */
      blockFields?: readonly B[];
    },
  ) {
    validateNoShareColumns(entityType, 'create item', Object.keys(options.createItem.shape));
    validateNoShareColumns(entityType, 'update ops', Object.keys(options.updateOps));
    validateNoAncestorColumns(entityType, 'update ops', Object.keys(options.updateOps));
    const blockFields = options.blockFields ?? [];
    const embeddedKeys = embeddedIdKeys(entityType);
    return {
      entityType,
      /** One create item with its `stx`; the module bounds the request array with `.array().min().max()`. */
      createItemSchema: widenBodySchema(entityType, options.createItem.extend({ stx: stxBaseSchema })),
      updateBodySchema: createUpdateSchema(entityType, options.updateOps),
      /** One row of a batch update, which takes no block field: one block document may fill a whole request body. */
      updateItemSchema: createUpdateItemSchema(entityType, omitKeys(options.updateOps, blockFields)),
      /** The create items in the current shape, without the embedded ids the writer does not read. */
      normalizeCreateItems: <T extends { stx: StxBase }>(ctx: ActorContext, items: T[]): Promise<T[]> =>
        keepReadableEmbeddedIds(
          ctx,
          embeddedKeys,
          items.map((item) => normalizeCreateItem(entityType, item)),
        ),
      /**
       * `resolveUpdateOps` of the ops without the embedded ids the writer adds and does not read, filtered once the
       * lenses renamed them: an older name of a host column would overwrite the filtered value.
       */
      resolveUpdateOps: async <T extends AnyRecord>(ctx: ActorContext, entity: AnyRecord & { stx: StxBase }, rawOps: T, rawStx: StxBase) => {
        const normalized = normalizeOps(entityType, rawOps, rawStx);
        const [ops] = await keepReadableEmbeddedIds(ctx, embeddedKeys, [normalized.ops], entity);
        return resolveNormalizedUpdateOps<T>(entity, ops, normalized.stx);
      },
      resolveServerUpdateOps: <T extends AnyRecord>(entity: AnyRecord & { stx: StxBase }, rawOps: T) =>
        resolveServerUpdateOps(entityType, entity, rawOps),
      /** Refuses (400) a create item or update ops whose `blockFields` reference media outside `organizationId`. */
      requireBlockFields: (input: AnyRecord, organizationId: string): void => {
        for (const field of blockFields) {
          const value = input[field];
          if (typeof value === 'string' && value) requireBlockMediaUrls(value, organizationId, entityType, field);
        }
      },
    };
  },
  channel<CS extends z.ZodRawShape, US extends z.ZodRawShape>(
    entityType: ChannelEntityType,
    options: { createItem: z.ZodObject<CS>; updateBody: z.ZodObject<US> },
  ) {
    validateNoAncestorColumns(entityType, 'update body', Object.keys(options.updateBody.shape));
    return {
      entityType,
      createItemSchema: widenBodySchema(entityType, options.createItem),
      updateBodySchema: widenBodySchema(entityType, options.updateBody),
      normalizeBody: <T extends AnyRecord>(body: T): T => normalizeBody(entityType, body),
    };
  },
};
