import { z } from '@hono/zod-openapi';
import type { InferSelectModel, Table } from 'drizzle-orm';
import { type BuildRefine, type BuildSchema, type CreateSelectSchema, createSchemaFactory, type NoUnknownKeys } from 'drizzle-orm/zod';
import { type UnservedColumnsOf, unservedColumnsOf } from '#/db/utils/served-columns';

const factory = createSchemaFactory({ zodInstance: z });

/** drizzle-zod's insert schema of a table, built on the backend's zod (`@hono/zod-openapi`). */
export const { createInsertSchema } = factory;

type Coerce = typeof factory extends { createSelectSchema: CreateSelectSchema<infer C> } ? C : never;
type Refine<T extends Table> = BuildRefine<T['_']['columns'], Coerce>;
type Served<T extends Table, TRefine extends Refine<T> | undefined> = z.ZodObject<
  Omit<BuildSchema<'select', T['_']['columns'], TRefine, Coerce>['shape'], UnservedColumnsOf<T>>
>;

/**
 * Select schema minus the columns no response carries (`UnservedColumnsOf`): a response schema built on a table never
 * carries its hash, its secret or a search column only the server reads. The omit is derived, not remembered per
 * schema. A hand `.omit()` of such a column is a type error, since the key is already gone. `refine` is drizzle-zod's
 * per-column override.
 */
export function createSelectSchema<T extends Table>(table: T): Served<T, undefined>;
export function createSelectSchema<T extends Table, TRefine extends Refine<T>>(
  table: T,
  refine: NoUnknownKeys<TRefine, InferSelectModel<T>>,
): Served<T, TRefine>;
export function createSelectSchema(table: Table, refine?: unknown): z.ZodObject<z.ZodRawShape> {
  // The overloads above carry the types; inside, an untyped shape is all the omit needs.
  const build = factory.createSelectSchema as (table: Table, refine?: unknown) => z.ZodObject<z.ZodRawShape>;
  const schema = build(table, refine);
  const keys = unservedColumnsOf(table);
  if (keys.length === 0) return schema;
  const mask: Record<string, true> = Object.fromEntries(keys.map((key) => [key, true as const]));
  return schema.omit(mask);
}

/** `schema` with a description on each named field, for the spec; its type stays `schema`'s. */
export const describeFields = <T extends z.ZodObject<z.ZodRawShape>>(
  schema: T,
  descriptions: Partial<Record<keyof T['shape'] & string, string>>,
): T => {
  // Zod v4 types `.shape` values as core `$ZodType`, which lacks `.describe`; at runtime the field is a full ZodType.
  const shape = schema.shape as Record<string, z.ZodType>;
  const patches: Record<string, z.ZodType> = {};
  for (const [key, text] of Object.entries(descriptions)) if (text) patches[key] = shape[key].describe(text);
  // `.extend()` widens to an index-signature shape, so restoring T needs a double cast; `.describe()` changes no types.
  return schema.extend(patches) as unknown as T;
};
