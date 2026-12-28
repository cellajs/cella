// review:unreviewed

import { z } from 'zod';
import { hierarchy } from '../../config/hierarchy-config.ts';
import { entityIdColumnKey } from '../config-builder/entity-id-column.ts';
import { recordFromKeys } from '../utils/object-keys.ts';

/**
 * The columns of a product row that decide who may read it and where it is: all the API reads from a CDC message.
 * A column the table lacks is absent.
 */
export const permissionRowDataSchema = z.object({
  ...recordFromKeys(
    hierarchy.channelTypes.map((channelType) => entityIdColumnKey(channelType)),
    () => z.string().nullable().optional(),
  ),
  id: z.string(),
  organizationId: z.string(),
  createdBy: z.string().nullable().optional(),
  deletedAt: z.string().nullable().optional(),
  publishedAt: z.string().nullable().optional(),
});

/** A product row's permission columns, as a CDC message carries them. */
export type PermissionRowData = z.infer<typeof permissionRowDataSchema>;
