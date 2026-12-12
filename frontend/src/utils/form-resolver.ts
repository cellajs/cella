// review:flipvanhaaren status:reviewed (2026-12-12, 523794b0)

import { zodResolver } from '@hookform/resolvers/zod';
import type { FieldValues, Resolver } from 'react-hook-form';
import { z } from 'zod';

const emptyBlanks = <V extends FieldValues>(shape: Record<string, z.ZodType>, values: V): V => {
  let result = values;
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== 'string' || value.trim() !== '' || !shape[key]) continue;
    const empty = shape[key].safeParse(null).success ? null : '';
    if (value === empty) continue;
    if (result === values) result = { ...values };
    Object.assign(result, { [key]: empty });
  }
  return result;
};

/** A blank field counts as empty: a cleared nullable field submits null and skips its length and format rules. */
export const formResolver = <Input extends FieldValues, Output, Context = unknown>(
  schema: z.ZodType<Output, Input>,
): Resolver<Input, Context, Output> => {
  const resolve = zodResolver<Input, Context, Output>(schema);
  const shape = schema instanceof z.ZodObject ? schema.shape : {};
  return (values, context, options) => resolve(emptyBlanks(shape, values), context, options);
};

export const formValuesOf = <S extends z.ZodObject>(schema: S, row: z.infer<S>): z.infer<S> => {
  const values: Partial<Record<string, unknown>> = row;
  // fromEntries types its keys as plain strings; they are the schema's keys
  return Object.fromEntries(Object.keys(schema.shape).map((key) => [key, values[key]])) as z.infer<S>;
};
