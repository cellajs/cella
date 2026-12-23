// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { validIdSchema, validSlugSchema } from '#/schemas';

const channelTypesBelowOrganization = appConfig.channelEntityTypes.filter((channelType) => channelType !== 'organization');

/** A channel below the organization only: an organization slug is unique across tenants, and its check has a budget of its own. */
export const checkSlugBodySchema = z.object({ slug: validSlugSchema, entityType: z.enum(channelTypesBelowOrganization) });

export const slugAvailabilitySchema = z.object({ available: z.boolean() });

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
