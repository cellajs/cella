// review:unreviewed

import { zApiError } from 'sdk/zod.gen';
import { z } from 'zod';

export const errorSearchSchema = z.object({ error: z.string().optional(), severity: zApiError.shape.severity.optional() });

interface ListQuery<E extends z.ZodEnum> {
  shape: { q: z.ZodOptional<z.ZodString>; orderBy: z.ZodDefault<z.ZodOptional<E>> };
}

export const listSearchDefaults = <E extends z.ZodEnum>({ shape }: ListQuery<E>) => ({ q: '', orderBy: shape.orderBy.parse(undefined) });

/** An absent or unknown `orderBy` falls back to `defaults.orderBy`; a `q` too long for the API is truncated. */
export const listSearchSchema = <E extends z.ZodEnum>(query: ListQuery<E>, defaults = listSearchDefaults(query)) => {
  const maxLength = query.shape.q.unwrap().maxLength ?? undefined;
  return z.object({
    q: query.shape.q.catch(({ value }) => String(value).slice(0, maxLength)),
    orderBy: query.shape.orderBy.unwrap().default(defaults.orderBy).catch(defaults.orderBy),
  });
};

/** `true` or `false` in the URL, absent when unset; a navigate may pass a boolean. */
export const booleanSearchParam = z
  .union([z.enum(['true', 'false']), z.boolean()])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === true || value === 'true'));

/** @public A comma-separated list in one key; values that `item` refuses drop out. */
export const csvSearchParam = <T extends string>(item: z.ZodType<T>) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((value) => {
      const values = value === undefined ? [] : Array.isArray(value) ? value : value.split(',');
      return values.filter((entry): entry is T => item.safeParse(entry).success);
    });
