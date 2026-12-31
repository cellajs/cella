// review:reviewed by:flipvanhaaren (2026-12-27, c2d2857f)

import { z } from 'zod';
import { hierarchy } from '../config/hierarchy-config.ts';
import { objectKeys } from './utils/object-keys.ts';

/** Frontend route that resolves a notification link to its subject's channel route. */
const notificationLinkPath = '/n';

/** A notification link's search: where the notification's subject sits. A link to a channel alone leaves out the product fields. */
export const notificationLinkSearchSchema = z.object({
  organizationId: z.string(),
  channelId: z.string(),
  channelType: z.enum(hierarchy.channelTypes),
  productType: z.enum(hierarchy.productTypes).optional(),
  subjectId: z.string().optional(),
  /** The subject's thread (a comment's host row), which the link opens and marks read. */
  threadId: z.string().optional(),
});

/** Where a product sits, as an inbox row and a notification link state it. */
export type ProductLocation = z.infer<typeof notificationLinkSearchSchema>;

/** The link's path with its search, for a redirect that stays in the frontend. */
export function buildNotificationPath(search: ProductLocation): string {
  const params = new URLSearchParams();
  for (const key of objectKeys(notificationLinkSearchSchema.shape)) {
    const value = search[key];
    if (value !== undefined) params.set(key, value);
  }
  return `${notificationLinkPath}?${params.toString()}`;
}

/** Absolute, self-describing link; it outlives the inbox row's retention because nothing is looked up. */
export const buildNotificationLink = (frontendUrl: string, search: ProductLocation): string => `${frontendUrl}${buildNotificationPath(search)}`;
