// review:unreviewed

import { z } from '@hono/zod-openapi';

const jsonRpcIdSchema = z.union([z.string(), z.number(), z.null()]);

/** A JSON-RPC 2.0 request, or a notification when it has no `id`. */
export const jsonRpcMessageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: jsonRpcIdSchema.optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export type JsonRpcMessage = z.infer<typeof jsonRpcMessageSchema>;

/** A JSON-RPC 2.0 response: `result` on success, `error` on failure. */
export const jsonRpcResponseSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: jsonRpcIdSchema,
  result: z.unknown().optional(),
  error: z.object({ code: z.int(), message: z.string(), data: z.unknown().optional() }).optional(),
});

export type JsonRpcResponse = z.infer<typeof jsonRpcResponseSchema>;

/** A JSON-RPC 2.0 response that reports a failure. */
export const jsonRpcErrorSchema = jsonRpcResponseSchema.required({ error: true });

export type JsonRpcError = z.infer<typeof jsonRpcErrorSchema>;
