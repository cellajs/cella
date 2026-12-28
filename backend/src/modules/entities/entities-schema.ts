// review:unreviewed

import { z } from '@hono/zod-openapi';
import { hierarchy } from 'shared';
import { validIdSchema, validSlugSchema } from '#/schemas';

/** A channel below the organization only: an organization slug is unique across tenants, and its check has a budget of its own. */
export const checkSlugBodySchema = z.object({ slug: validSlugSchema, entityType: z.enum(hierarchy.channelTypesBelowOrganization) });

export const slugAvailabilitySchema = z.object({ available: z.boolean() });

/** Target channel for archive/unarchive (organizations are archived via their tenant). */
export const channelArchiveBodySchema = z.object({
  channelType: z.enum(hierarchy.channelTypesBelowOrganization),
  channelId: validIdSchema,
  includeDescendants: z
    .boolean()
    .optional()
    .openapi({ description: 'Also archive or unarchive descendant channels the caller can update. Disabled by default.' }),
});

/** View count from product counters, present on product reads that join or fetch them. */
export const productViewCountSchema = z.number().int().min(0).optional();
