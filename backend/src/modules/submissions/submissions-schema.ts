// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { submissionKinds, submissionsTable } from '#/modules/submissions/submissions-db';
import { mockSubmissionResponse } from '#/modules/submissions/submissions-mocks';
import { listQuerySchema, orderByQuerySchema, validEmailSchema } from '#/schemas';

export const submissionSchema = createSelectSchema(submissionsTable)
  .omit({ emailedAt: true, approvedAt: true, approvedBy: true })
  .extend({ kind: z.enum(submissionKinds), invited: z.boolean() })
  .openapi('Submission', {
    description:
      'Public site submission such as a contact message, waitlist sign-up, or info request. Anyone can submit one; system admins can list them.',
    example: mockSubmissionResponse(),
    'x-tags': schemaTags('data', 'submissions', 'cella'),
  });

export const submissionCreateBodySchema = z.object({
  email: validEmailSchema,
  kind: submissionSchema.shape.kind,
  /** A contact message runs to a few paragraphs; a waitlist entry or info request has none. */
  message: z.string().max(5000).nullable(),
});

export const submissionListQuerySchema = listQuerySchema.extend({
  orderBy: orderByQuerySchema(['id', 'email', 'kind', 'createdAt'], 'createdAt desc'),
});
