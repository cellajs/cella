// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { recordFromKeys, roles } from 'shared';

/** A channel's members per role and in `total`, plus its open invitations as `pending` for a reader who lists them. */
export const membershipCountSchema = z.object({
  ...recordFromKeys(roles.all, () => z.number()),
  pending: z.number().optional(),
  total: z.number(),
});
