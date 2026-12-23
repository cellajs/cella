// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { validIdSchema, validSlugSchema } from '#/schemas';

export const checkSlugBodySchema = z.object({ slug: validSlugSchema, entityType: z.enum(appConfig.channelEntityTypes) });

export const slugAvailabilitySchema = z.object({ available: z.boolean() });

const channelTypesBelowOrganization = appConfig.channelEntityTypes.filter((channelType) => channelType !== 'organization');

/** Target channel for archive/unarchive (organizations are archived via their tenant). */
export const channelArchiveBodySchema = z.object({
  channelType: z.enum(channelTypesBelowOrganization),
  channelId: validIdSchema,
  includeDescendants: z
    .boolean()
    .optional()
    .openapi({ description: 'Also archive or unarchive descendant channels the caller can update. Disabled by default.' }),
});

/** View count from product counters, present on product reads that join or fetch them. */
export const productViewCountSchema = z.number().int().min(0).optional();
