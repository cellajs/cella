// review:unreviewed

import { z } from '@hono/zod-openapi';
import { accessScopes, appConfig, hierarchy, roles } from 'shared';
import { schemaTags } from '#/core/openapi-helpers';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountStatuses, serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { mockApiKeyResponse, mockCreatedApiKeyResponse, mockServiceAccountResponse } from '#/modules/service-accounts/service-accounts-mocks';
import { listQuerySchema, organizationParamSchema, validIdSchema, validNameSchema } from '#/schemas';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { auditShape } from '#/schemas/entity-base';

/** The only scopes an API key may be narrowed to, from the policy matrix. */
const offeredAccessScopeSchema = z.enum(accessScopes.offered);

const roleBindingSchema = z.object({
  channelType: z.enum(appConfig.channelEntityTypes),
  channelId: validIdSchema,
  organizationId: validIdSchema,
  // A binding carries its channel's role, and a channel may declare roles the organization does not.
  role: z.enum(roles.all),
});

/** A role binding of a service account, stored on the account row. */
export type RoleBinding = z.infer<typeof roleBindingSchema>;

/** The path of one service account in its organization. */
export const serviceAccountParamSchema = organizationParamSchema.extend({ serviceAccountId: validIdSchema });

/** The path of one API key of one service account. */
export const apiKeyParamSchema = serviceAccountParamSchema.extend({ apiKeyId: validIdSchema });

export const serviceAccountSchema = z
  .object({
    ...createSelectSchema(serviceAccountsTable).shape,
    ...auditShape,
    status: z.enum(serviceAccountStatuses),
    bindings: z.array(roleBindingSchema),
    /** The role of the account's one organization binding. */
    role: z.enum(hierarchy.getRoles('organization')),
    /** Time of the account's last authenticated request, to five minutes; null until the first. */
    lastSeenAt: z.string().nullable(),
  })
  .openapi('ServiceAccount', {
    description:
      'Non-human actor scoped to a single organization that authenticates via API keys and holds channel role bindings. Managed by organization admins.',
    example: mockServiceAccountResponse(),
    'x-tags': schemaTags('data', 'service-accounts', 'cella'),
  });

export const apiKeySchema = createSelectSchema(apiKeysTable)
  .omit({ revokedBy: true })
  .extend({ scopes: z.array(z.enum(accessScopes.all)), createdBy: nullableActorRefSchema })
  .openapi('ApiKey', {
    description:
      'Secret authentication key for a service account, sent via `Authorization: Bearer` or `x-api-key`. Only the prefix and last four characters are returned after creation; keys can expire or be revoked.',
    example: mockApiKeyResponse(),
    'x-tags': schemaTags('data', 'service-accounts', 'cella'),
  });

/** Returned once, at creation or roll: the only time the plaintext API key exists outside the caller. */
export const createdApiKeySchema = apiKeySchema
  .extend({ secret: z.string().describe('Plaintext API key secret, returned once at creation and never shown again.') })
  .openapi({ description: 'Newly created API key including its full plaintext secret, returned once only.', example: mockCreatedApiKeyResponse() });

const apiKeyInputSchema = z.object({
  name: validNameSchema,
  /** Mask over the account's bindings; `all` means every offered scope that exists when the API key is issued. */
  scopes: z.union([z.literal('all'), z.array(offeredAccessScopeSchema).min(1).max(accessScopes.all.length)]),
  expiresAt: z.string().max(64).pipe(z.iso.datetime()).openapi({ format: 'date-time' }).optional(),
});

/** Roll: a successor API key that takes the existing API key's scopes and expiry. */
const rollApiKeyBodySchema = z.object({
  name: validNameSchema,
  rollFrom: validIdSchema,
  /** Days the rolled API key stays valid, long enough to deploy the successor. */
  rollOverlapDays: z.number().int().min(0).max(30).default(7),
});

// The roll comes first in the union: any body that specifies `rollFrom` is a roll.
export const createApiKeyBodySchema = z.union([rollApiKeyBodySchema, apiKeyInputSchema]);

export const createServiceAccountBodySchema = z.object({
  name: validNameSchema,
  /** Organization role of the account; capped at the creator's own role. */
  role: z.enum(hierarchy.getRoles('organization')),
  /** One-step "create API key": the first API key is issued together with the account. */
  apiKey: apiKeyInputSchema.optional(),
});

export const updateServiceAccountBodySchema = z.object({
  name: validNameSchema.optional(),
  status: z.enum(serviceAccountStatuses).exclude(['pending']).optional(),
});

export const createServiceAccountResponseSchema = z.object({ serviceAccount: serviceAccountSchema, apiKey: createdApiKeySchema.optional() });

export const serviceAccountListQuerySchema = listQuerySchema;

export type ApiKeyInput = z.infer<typeof apiKeyInputSchema>;
export type ServiceAccountListQuery = z.infer<typeof serviceAccountListQuerySchema>;
