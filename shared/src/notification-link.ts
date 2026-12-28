// review:reviewed by:flipvanhaaren (2026-12-27, c2d2857f)

import { z } from 'zod';
import { hierarchy } from '../config/hierarchy-config.ts';
import { objectKeys } from './utils/object-keys.ts';

/** Frontend route that resolves a notification link to its subject's channel route. */
const notificationLinkPath = '/n';

/** A notification link's search: the subject's location from the notification row, and `nid` to mark read on open. */
export const notificationLinkSearchSchema = z.object({
  organizationId: z.string(),
  channelId: z.string(),
  channelType: z.enum(hierarchy.channelTypes),
  productType: z.enum(hierarchy.productTypes).optional(),
  subjectId: z.string().optional(),
  /** The subject's thread (a comment's host row), which the link opens. */
  threadId: z.string().optional(),
  nid: z.string().optional(),
});

export type NotificationLinkSearch = z.infer<typeof notificationLinkSearchSchema>;

/** Where a product sits: an inbox row, or a notification link without its `nid`. */
export type ProductLocation = Omit<NotificationLinkSearch, 'nid'>;

/** The link's path with its search, for a redirect that stays in the frontend. */
export function buildNotificationPath(search: NotificationLinkSearch): string {
  const params = new URLSearchParams();
  for (const key of objectKeys(notificationLinkSearchSchema.shape)) {
    const value = search[key];
    if (value !== undefined) params.set(key, value);
  }
  return `${notificationLinkPath}?${params.toString()}`;
}

/** Absolute, self-describing link; it outlives the inbox row's retention because nothing is looked up. */
export const buildNotificationLink = (frontendUrl: string, search: NotificationLinkSearch): string =>
  `${frontendUrl}${buildNotificationPath(search)}`;
