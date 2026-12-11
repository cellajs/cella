// review status:unreviewed

import { z } from 'zod';

/** Search both operations views share: the view toggle carries it across. */
export const operationSearchSchema = z.object({ q: z.string().optional(), filter: z.string().optional() });

/** `operationTag` is a string because tag names are fetched at runtime. */
export const operationsRouteSearchParamsSchema = operationSearchSchema.extend({ operationTag: z.string().optional() });

/** `orderBy` in a list route's format (`method desc`). Columns are fetched at runtime: any column name passes. */
export const operationsTableRouteSearchParamsSchema = operationSearchSchema.extend({
  orderBy: z
    .templateLiteral([z.string(), ' ', z.enum(['asc', 'desc'])])
    .optional()
    .catch(undefined),
});

/** `schemaTag` is a string because the backend configures the schema tag names. */
export const schemasRouteSearchParamsSchema = z.object({ schemaTag: z.string().optional() });
