// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, type ProductEntityType } from 'shared';
import { batchCreateMax, batchUpdateMax } from 'shared/api-constants';
import type { ActorContext } from '#/core/context';
import { registerFieldOperations, requireNoAncestorColumns } from '#/core/openapi-validation';
import { isArrayDelta } from '#/core/stx/array-delta';
import { resolveFieldOps, type StxRow } from '#/core/stx/resolve-update';
import { requestOrganizationId } from '#/db/utils/request-organization';
import { shareColumns } from '#/db/utils/share-columns';
import { filterExistingProductIds } from '#/modules/entities/embedding-queries';
import { refineHomeIds } from '#/permissions/product-home';
import { translatedError, validUuidSchema } from '#/schemas/common-schemas';
import { type StxBase, stxBaseSchema } from '#/schemas/sync-transaction-schemas';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

const shareColumnNames = Object.keys(shareColumns());

/** A host body key holding an id array of embedded rows. */
interface EmbeddedIdKey {
  key: string;
  embeddedProductType: ProductEntityType;
}

const embeddedIdKeys = (entityType: ProductEntityType): EmbeddedIdKey[] =>
  appConfig.productEmbeddings
    .filter(({ hostProductType }) => hostProductType === entityType)
    .map(({ embeddedProductType, hostColumn }) => ({ key: hostColumn, embeddedProductType }));

const registeredTypes = new Set<string>();

/** The product types whose module registered its bodies; the registry test compares them with the config. */
export const productTypesWithBodies = (): ReadonlySet<string> => registeredTypes;

/** One row's `{ ops, stx }`: an op is an AWSet delta (`{ add, remove }`) or an LWW scalar, ordered by its time in `stx`. */
const updateShape = <T extends z.ZodRawShape>(opsShape: T) => ({
  ops: z.object(opsShape).partial().describe('Fields to update; provide at least one field.'),
  stx: stxBaseSchema.optional(),
});

/** Update schema for `{ ops, stx }`. */
export const createUpdateSchema = <T extends z.ZodRawShape>(opsShape: T) =>
  registerFieldOperations(z.object(updateShape(opsShape)).superRefine(checkOps));

/** At least one op, and no time but a scalar op's. */
function checkOps(val: { ops: Record<string, unknown>; stx?: StxBase }, ctx: z.RefinementCtx) {
  if (Object.keys(val.ops).length === 0) {
    ctx.addIssue({ code: 'custom', message: 'At least one op must be provided', path: ['ops'] });
  }

  for (const field of Object.keys(val.stx?.fieldTimestamps ?? {})) {
    if (!Object.hasOwn(val.ops, field) || isArrayDelta(val.ops[field])) {
      ctx.addIssue({ code: 'custom', message: `Timestamp "${field}" does not match a scalar op`, path: ['stx', 'fieldTimestamps', field] });
    }
  }
}

/** Shared batch-update response semantics appended to each route's `description`. */
export const batchUpdateTerms = 'Rows the caller may not update are listed in `rejectedIds`. A row whose ops change nothing is returned as stored.';

/** A product's batch update body: its rows, each the single update's `{ ops, stx }` with the id of a different row. */
const createBatchUpdateBodySchema = <T extends z.ZodRawShape>(opsShape: T) =>
  z
    .object({ id: validUuidSchema.describe('ID of the item to update.'), ...updateShape(opsShape) })
    .superRefine(checkOps)
    .array()
    .min(1)
    .max(batchUpdateMax)
    .refine(
      (items) => new Set(items.map(({ id }) => id.toLowerCase())).size === items.length,
      translatedError('error:invalid_duplicate_items', { name: 'ID' }),
    )
    .describe(`Items to update in one transaction (up to ${batchUpdateMax} unique IDs).`);

/** The create and update body schemas of one product type, with the checks its operations run on those bodies. */
export function productBodies<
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
  /** Resolves the request organization only when block fields exist; other products may be written outside guards. */
  const requireRequestBlockFields = (ctx: ActorContext, inputs: Record<string, unknown>[]): void => {
    if (!blockFields.length) return;
    const organizationId = requestOrganizationId(ctx, entityType);
    for (const input of inputs) requireBlockFields(input, organizationId);
  };
  return {
    /** A batch create's items, each with the home ids its type takes; a module adds a rule of its own with `.superRefine(...)`. */
    createManyBodySchema: options.createItem.array().min(1).max(batchCreateMax).superRefine(refineHomeIds(entityType)),
    updateBodySchema: createUpdateSchema(options.fieldOps),
    /** A batch update's rows take no block field: one description may fill a whole request body. */
    batchUpdateBodySchema: createBatchUpdateBodySchema(omitKeys(options.fieldOps, blockFields)),
    /**
     * The create items without the embedded ids the writer does not read.
     * @throws AppError 400 for a block field that references media outside the request's organization.
     */
    normalizeCreateItems: <T extends Record<string, unknown>>(ctx: ActorContext, items: T[]): Promise<T[]> => {
      requireRequestBlockFields(ctx, items);
      return keepReadableEmbeddedIds(ctx, embeddedKeys, items);
    },
    /**
     * Resolves the ops without the embedded ids the writer does not read.
     * @throws AppError 400 for a block field that references media outside the request's organization.
     */
    resolveFieldOps: async <T extends Record<string, unknown>>(ctx: ActorContext, entity: StxRow, rawOps: T, stx?: StxBase) => {
      requireRequestBlockFields(ctx, [rawOps]);
      const [ops] = await keepReadableEmbeddedIds(ctx, embeddedKeys, [rawOps], entity);
      return resolveFieldOps<T>(entity, ops, stx);
    },
    /** Rejects (400) server-built `blockFields` referencing media outside `organizationId`. */
    requireBlockFields,
  };
}

/** Rejects at boot any body specifying a share column; only `~share` and `~unshare` write them. */
function validateNoShareColumns(entityType: ProductEntityType, body: string, fields: string[]) {
  const named = fields.filter((field) => shareColumnNames.includes(field));
  if (named.length) {
    throw new Error(`[productBodies] The ${entityType} ${body} specifies ${named.join(', ')}, which only ~share and ~unshare write. Leave it out.`);
  }
}

function omitKeys<S extends object, K extends PropertyKey>(shape: S, keys: readonly K[]): Omit<S, K> {
  const kept = { ...shape };
  for (const key of keys) Reflect.deleteProperty(kept, key);
  return kept;
}

/** Drops from `items` the embedded ids the writer does not read; an id the update's `stored` row holds stays. */
async function keepReadableEmbeddedIds<V extends Record<string, unknown>>(
  ctx: ActorContext,
  keys: EmbeddedIdKey[],
  items: V[],
  stored?: Record<string, unknown>,
) {
  let kept = items;
  for (const { key, embeddedProductType } of keys) {
    const ids = kept.flatMap((item) => namedIds(item[key]));
    if (ids.length === 0) continue;
    const held = stored ? namedIds(stored[key]) : [];
    const readable = new Set(await filterExistingProductIds(ctx, { entityType: embeddedProductType, ids, held }));
    kept = kept.map((item) => (key in item ? Object.assign({ ...item }, { [key]: keepIds(item[key], readable) }) : item));
  }
  return kept;
}

function namedIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((id) => typeof id === 'string');
  return isArrayDelta(value) ? value.add : [];
}

/** `value` with only the ids of `kept`, lowercased like stored ids. */
function keepIds(value: unknown, kept: Set<string>): unknown {
  const keep = (ids: string[]) => ids.map((id) => id.toLowerCase()).filter((id) => kept.has(id));
  if (Array.isArray(value)) return keep(namedIds(value));
  return isArrayDelta(value) ? { ...value, add: keep(value.add) } : value;
}
