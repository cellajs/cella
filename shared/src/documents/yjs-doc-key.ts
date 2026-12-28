// review:unreviewed

import { z } from 'zod';
import { hierarchy } from '../../config/hierarchy-config.ts';

/** A collaborative document: its entity, and the organization its rows are stored and read under. */
export const yjsDocKeySchema = z.object({
  entityType: z.enum(hierarchy.productTypes),
  entityId: z.string().min(1),
  organizationId: z.string().min(1),
});

export type YjsDocKey = z.infer<typeof yjsDocKeySchema>;
