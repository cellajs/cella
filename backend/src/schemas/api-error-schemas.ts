// review:unreviewed

import { z } from '@hono/zod-openapi';
import { severityLevels } from 'shared';
import { schemaTags } from '#/core/openapi-helpers';
import { mockApiError } from '#/schemas/api-error-mocks';
import { entityTypeSchema } from '#/schemas/common-schemas';

const errorStatusCodeSchema = z.number().int().min(400).max(599);

/** Allowed value type for RFC 9457 extension members, including dynamic values interpolated into `detail` and other machine-readable fields. */
export const errorMemberValueSchema = z.union([z.number(), z.string(), z.array(z.string()), z.boolean(), z.null()]);

export const apiErrorSchema = z
  .object({
    type: z.string().openapi({
      description: 'Stable machine-readable error code formatted as a relative URI reference (for example, `invalid_request`).',
    }),
    title: z.string().openapi({ description: 'Short, static summary of the error `type`. Contains no request-specific data and is safe to log.' }),
    status: errorStatusCodeSchema,
    detail: z
      .string()
      .openapi({ description: 'Explanation specific to this occurrence. May include values from the request and is omitted from server logs.' }),
    instance: z.string().optional().openapi({
      description: 'Request ID matching the `X-Request-Id` response header and server logs. Include this value when reporting an error.',
    }),
    severity: z.enum(severityLevels),
    entityType: entityTypeSchema.optional(),
    /** Release (git SHA) of the server that responded; during a rollout it can differ from the client version. */
    version: z.string().optional(),
    path: z.string().optional(),
    method: z.string().optional(),
    timestamp: z.string().optional(),
  })
  .catchall(errorMemberValueSchema)
  .openapi('ApiError', {
    description:
      'RFC 9457 Problem Details (`application/problem+json`) error response body where `type` identifies the error code, `title` describes the type, and `detail` describes this occurrence. Additional properties are stable extension members exposing dynamic values from `detail` or structured metadata such as `retryAfter` on rate-limit errors.',
    example: mockApiError(),
    'x-tags': schemaTags('errors', 'cella'),
  });

/** Top-level fields populated directly by the error body; `AppError` `meta` excludes these keys. */
export type ProblemMember = keyof typeof apiErrorSchema.shape;
