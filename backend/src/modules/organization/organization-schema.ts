// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig, recordFromKeys } from 'shared';
import { objectKeys } from 'shared/utils/object-keys';
import { schemaTags } from '#/core/openapi-helpers';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { membershipBaseSchema } from '#/modules/memberships/memberships-schema';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganizationResponse } from '#/modules/organization/organization-mocks';
import {
  channelListQuerySchema,
  languageSchema,
  maxLength,
  regionCodeSchema,
  timeZoneSchema,
  validCDNUrlSchema,
  validEmailSchema,
  validNameSchema,
  validSlugSchema,
  validTempIdSchema,
  validUrlSchema,
} from '#/schemas';
import { channelIncludedSchema } from '#/schemas/channel-included';
import { auditShape } from '#/schemas/entity-base';
import { mergePatchSchema } from '#/schemas/merge-patch-schema';
import { setupConfigSchema } from '#/schemas/schemas.app';
import { channelToolsConfigSchema } from '#/schemas/tools-config';

const organizationIncludedSchema = channelIncludedSchema('organization');

const organizationFlagKeys = objectKeys(appConfig.defaultOrganizationFlags);
const organizationFlagsSchema = z.object(recordFromKeys(organizationFlagKeys, () => z.boolean()));

export const organizationSchema = z
  .object({
    ...createSelectSchema(organizationsTable).shape,
    ...auditShape,
    languageCodes: z.array(languageSchema).min(1),
    organizationFlags: organizationFlagsSchema,
    setupConfig: setupConfigSchema,
    toolsConfig: channelToolsConfigSchema('organization'),
    included: organizationIncludedSchema,
  })
  .openapi('Organization', {
    description:
      'Top-level channel entity that owns memberships, roles, and nested channels in a 1:1 relationship with its tenant. Returned with `included` membership, counts, and member previews.',
    example: mockOrganizationResponse(),
    'x-tags': schemaTags('data', 'organizations', 'cella'),
  });

export const organizationWithMembershipSchema = organizationSchema.extend({
  included: organizationIncludedSchema.extend({ membership: membershipBaseSchema }),
});

/** One item: a tenant holds one organization. */
export const organizationCreateBodySchema = z
  .object({
    id: validTempIdSchema,
    name: validNameSchema,
    slug: validSlugSchema,
    draft: z.boolean().optional().openapi({
      description:
        'Create as an unpublished draft; only prepare roles can be invited until published. Ignored unless the hierarchy enables `drafts` for organizations.',
    }),
  })
  .array()
  .min(1)
  .max(1);

export const organizationUpdateBodySchema = z
  .object({
    slug: validSlugSchema,
    name: validNameSchema,
    shortName: validNameSchema.nullable(),
    regionCode: regionCodeSchema.nullable(),
    timeZone: timeZoneSchema.nullable(),
    defaultLanguageCode: languageSchema,
    languageCodes: z.array(languageSchema).min(1).max(64),
    // A union keeps `null` in the spec: the email schema states its own OpenAPI type, which `.nullable()` leaves as is.
    notificationEmail: z.union([validEmailSchema, z.null()]),
    color: z.string().max(maxLength.field).nullable(),
    thumbnailUrl: validCDNUrlSchema.nullable(),
    bannerUrl: validCDNUrlSchema.nullable(),
    websiteUrl: validUrlSchema.nullable(),
    welcomeText: z.string().max(maxLength.html).nullable(),
    chatSupport: z.boolean(),
    organizationFlags: mergePatchSchema(organizationFlagsSchema),
    setupConfig: mergePatchSchema(setupConfigSchema),
    toolsConfig: mergePatchSchema(channelToolsConfigSchema('organization')),
  })
  .partial();

export const organizationPublishResponseSchema = z.object({
  organization: organizationSchema,
  invitationCount: z.number().int().min(0).openapi({ description: 'Number of draft invitations sent upon publishing.' }),
});

export const organizationListQuerySchema = channelListQuerySchema.extend({
  slug: validSlugSchema
    .optional()
    .describe('Exact organization slug. Narrows the readable organizations, so a slug of an organization the caller cannot read lists nothing.'),
});

export const organizationCheckSlugBodySchema = z.object({ slug: validSlugSchema });
