// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { appConfig, type ProductEntityType } from 'shared';
import type { ActorContext } from '#/core/context';
import { requireNoAncestorColumns } from '#/core/openapi-validation';
import { batchUpdateBodySchema, createUpdateItemSchema, createUpdateSchema } from '#/core/schema-evolution/update-schema';
import { isArrayDelta } from '#/core/stx/array-delta';
import { resolveFieldOps, resolveServerFieldOps, type StxRow } from '#/core/stx/resolve-update';
import { requestOrganization } from '#/db/utils/request-organization';
import { shareColumns } from '#/db/utils/share-columns';
import { filterExistingProductIds } from '#/modules/entities/embedding-queries';
import { type StxBase, stxBaseSchema } from '#/schemas/sync-transaction-schemas';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

const omitKeys = <S extends object, K extends PropertyKey>(shape: S, keys: readonly K[]): Omit<S, K> => {
  const kept = { ...shape };
  for (const key of keys) Reflect.deleteProperty(kept, key);
  return kept;
};

const shareColumnNames = Object.keys(shareColumns());

/** Refuses at boot a body that names a share column: only `~share` and `~unshare` write them, after their checks. */
const validateNoShareColumns = (entityType: ProductEntityType, body: string, fields: string[]) => {
  const named = fields.filter((field) => shareColumnNames.includes(field));
  if (named.length) {
    throw new Error(`[evolutionContract] The ${entityType} ${body} names ${named.join(', ')}, which only ~share and ~unshare write. Leave it out.`);
  }
};

/** A host body key holding embedded ids: the id array `hostColumn`, or `<hostColumn>Id` for a single reference. */
interface EmbeddedIdKey {
  key: string;
  embeddedProductType: ProductEntityType;
}

const embeddedIdKeys = (entityType: ProductEntityType): EmbeddedIdKey[] =>
  appConfig.productEmbeddings
    .filter(({ hostProductType }) => hostProductType === entityType)
    .flatMap(({ embeddedProductType, hostColumn }) => [hostColumn, `${hostColumn}Id`].map((key) => ({ key, embeddedProductType })));

const namedIds = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((id) => typeof id === 'string');
  return isArrayDelta(value) ? value.add : [];
};

/** `value` with only the ids of `kept`, lowercased like stored ids; undefined for a single reference not kept. */
const keepIds = (value: unknown, kept: Set<string>): unknown => {
  const keep = (ids: string[]) => ids.map((id) => id.toLowerCase()).filter((id) => kept.has(id));
  if (typeof value === 'string') return keep([value])[0];
  if (Array.isArray(value)) return keep(namedIds(value));
  return isArrayDelta(value) ? { ...value, add: keep(value.add) } : value;
};

/** Drops from `items` the embedded ids the writer does not read; an id the update's `stored` row holds stays. */
const keepReadableEmbeddedIds = async <V extends Record<string, unknown>>(
  ctx: ActorContext,
  keys: EmbeddedIdKey[],
  items: V[],
  stored?: Record<string, unknown>,
) => {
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

const registeredTypes = new Set<string>();

/** The product types whose module registered its bodies; the registry test compares them with the config. */
export const contractEntityTypes = (): ReadonlySet<string> => registeredTypes;

/** One registration point per product type for its create and update body schemas. */
export const evolutionContract = {
  product<
    TCreateShape extends z.ZodRawShape,
    TFieldOps extends z.ZodRawShape,
    TBlockField extends (keyof TCreateShape & string) | (keyof TFieldOps & string) = never,
  >(
    entityType: ProductEntityType,
    options: {
      createItem: z.ZodObject<TCreateShape>;
      fieldOps: TFieldOps;
      /** Block-document fields (BlockNote JSON) whose media references are checked on create and update. */
      blockFields?: readonly TBlockField[];
    },
  ) {
    registeredTypes.add(entityType);
    validateNoShareColumns(entityType, 'create item', Object.keys(options.createItem.shape));
    validateNoShareColumns(entityType, 'field ops', Object.keys(options.fieldOps));
    requireNoAncestorColumns(entityType, 'field ops', Object.keys(options.fieldOps));
    const blockFields = options.blockFields ?? [];
    const embeddedKeys = embeddedIdKeys(entityType);
    const requireBlockFields = (input: Record<string, unknown>, organizationId: string): void => {
      for (const field of blockFields) {
        const value = input[field];
        if (typeof value === 'string' && value) requireBlockMediaUrls(value, organizationId, entityType, field);
      }
    };
    /** Reads the request's organization only for a product with block fields: a product without any is written outside the guards too. */
    const requireRequestBlockFields = (ctx: ActorContext, inputs: Record<string, unknown>[]): void => {
      if (!blockFields.length) return;
      const { organizationId } = requestOrganization(ctx, entityType);
      for (const input of inputs) requireBlockFields(input, organizationId);
    };
    return {
      entityType,
      /** One create item with its `stx`; the module bounds the request array with `.array().min().max()`. */
      createItemSchema: options.createItem.extend({ stx: stxBaseSchema }),
      updateBodySchema: createUpdateSchema(options.fieldOps),
      /** A batch update's rows take no block field: one description may fill a whole request body. */
      batchUpdateBodySchema: batchUpdateBodySchema(createUpdateItemSchema(omitKeys(options.fieldOps, blockFields))),
      /**
       * The create items without the embedded ids the writer does not read.
       * @throws AppError 400 for a block field that references media outside the request's organization.
       */
      normalizeCreateItems: <T extends { stx: StxBase }>(ctx: ActorContext, items: T[]): Promise<T[]> => {
        requireRequestBlockFields(ctx, items);
        return keepReadableEmbeddedIds(ctx, embeddedKeys, items);
      },
      /**
       * Resolves the ops without the embedded ids the writer does not read.
       * @throws AppError 400 for a block field that references media outside the request's organization.
       */
      resolveFieldOps: async <T extends Record<string, unknown>>(ctx: ActorContext, entity: StxRow, rawOps: T, rawStx: StxBase) => {
        requireRequestBlockFields(ctx, [rawOps]);
        const [ops] = await keepReadableEmbeddedIds(ctx, embeddedKeys, [rawOps], entity);
        return resolveFieldOps<T>(entity, ops, rawStx);
      },
      resolveServerFieldOps: <T extends Record<string, unknown>>(entity: StxRow, rawOps: T) => resolveServerFieldOps(entity, rawOps),
      /** For a block document the server builds itself: refuses (400) `blockFields` of `input` that reference media outside `organizationId`. */
      requireBlockFields,
    };
  },
};
