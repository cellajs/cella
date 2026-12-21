// review:unreviewed

import { z } from '@hono/zod-openapi';
import { recordFromKeys, tenantKindValues } from 'shared';
import { schemaTags } from '#/core/openapi-helpers';
import { createInsertSchema, createSelectSchema } from '#/db/utils/drizzle-schema';
import { knownAuthMethods } from '#/modules/auth/core';
import { quotaKeys } from '#/modules/tenants/tenant-restrictions';
import { tenantStatuses, tenantsTable } from '#/modules/tenants/tenants-db';
import { mockTenantResponse } from '#/modules/tenants/tenants-mocks';
import { csvQuerySchema, listQuerySchema, minimalBaseSchema, orderByQuerySchema } from '#/schemas';
import { auditShape } from '#/schemas/entity-base';
import { mergePatchSchema } from '#/schemas/merge-patch-schema';

const tenantStatusSchema = z.enum(tenantStatuses);
const tenantKindSchema = z.enum(tenantKindValues);

/** A cap: how many the tenant may take, `0` none, or `unlimited`. */
const capSchema = z.union([z.number().int().min(0), z.literal('unlimited')]);

const rateLimitsSchema = z.object({
  apiPointsPerHour: capSchema.describe(
    'Maximum API points per hour per actor in this tenant (`unlimited` disables the tenant cap; the global safety ceiling still applies).',
  ),
  invitationEmailsPerDay: capSchema.describe('Maximum invitation emails per day sent by this tenant, including resends.'),
});

const quotasSchema = z
  .object(recordFromKeys(quotaKeys, () => capSchema))
  .describe('Per-tenant caps on entities, service accounts, API keys, and LTI connections.');

const restrictionsSchema = z.object({
  quotas: quotasSchema,
  rateLimits: rateLimitsSchema,
  allowUnregisteredClients: z
    .boolean()
    .describe('Whether members can consent to unregistered OAuth clients (such as AI clients using a Client ID Metadata Document).'),
});

/** What a tenant may hold and spend: the config defaults under the patch in `tenants.restrictions`. */
export type Restrictions = z.infer<typeof restrictionsSchema>;

export const tenantSchema = z
  .object({
    ...createSelectSchema(tenantsTable, {
      kind: tenantKindSchema.describe('Tenant purpose: `live` for customers, `test` for staff and automated runs, `demo` for visitors.'),
      expiresAt: z
        .union([z.string(), z.null()])
        .describe('Timestamp when the tenant and all its data are deleted, or null for no expiration; always set for `demo` tenants.'),
      restrictions: restrictionsSchema,
      authMethods: z.array(z.enum(knownAuthMethods)),
    }).shape,
    ...auditShape,
    organization: minimalBaseSchema('organization').nullable().describe('Organization owned by this tenant, or null if none has been created yet.'),
  })
  .openapi('Tenant', {
    description:
      'Top-level isolation and billing boundary in a 1:1 relationship with a single organization. System admins list and update tenants; signed-in users can create their own.',
    example: mockTenantResponse(),
    'x-tags': schemaTags('data', 'tenants', 'cella'),
  });

export const updateTenantBodySchema = createInsertSchema(tenantsTable, {
  status: tenantStatusSchema,
  authMethods: z.array(z.enum(knownAuthMethods)).max(knownAuthMethods.length),
  expiresAt: z
    .string()
    .max(64)
    .pipe(z.iso.datetime())
    .refine((value) => Date.parse(value) > Date.now(), 'The end must lie in the future')
    .openapi({ format: 'date-time' })
    .nullable()
    .describe('Timestamp when the tenant and all its data are deleted, or `null` for no expiration; `demo` tenants must keep an expiration.'),
})
  .pick({ status: true, authMethods: true, expiresAt: true })
  .partial()
  .extend({
    restrictions: mergePatchSchema(restrictionsSchema)
      .optional()
      .describe(
        'Merge patch over default tenant restrictions: set fields are stored, omitted fields remain unchanged, and `null` resets a field to the app default.',
      ),
  });

/** The kind filter of an admin list: absent lists the kinds `appConfig.tenantKinds` marks `listed`. */
const tenantKindsQuerySchema = csvQuerySchema(tenantKindSchema, tenantKindValues.length).describe(
  'Comma-separated tenant kinds to list (`live`, `test`, `demo`); omit to list default kinds.',
);

export const tenantListQuerySchema = listQuerySchema.extend({
  orderBy: orderByQuerySchema(['createdAt', 'organization'], 'createdAt desc'),
  status: tenantStatusSchema.optional().describe('Filter tenants by status.'),
  kind: tenantKindsQuerySchema,
});
