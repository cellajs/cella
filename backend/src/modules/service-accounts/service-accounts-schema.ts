import { z } from '@hono/zod-openapi';
import { accessScopes, appConfig, hierarchy, roles } from 'shared';
import { schemaTags } from '#/core/openapi-helpers';
import { createSelectSchema } from '#/db/utils/drizzle-schema';
import { apiKeysTable } from '#/modules/service-accounts/api-keys-db';
import { serviceAccountStatuses, serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { mockApiKeyResponse, mockCreatedApiKeyResponse, mockServiceAccountResponse } from '#/modules/service-accounts/service-accounts-mocks';
import { listQuerySchema, tenantOrgParamSchema, validIdSchema, validNameSchema } from '#/schemas';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { auditShape } from '#/schemas/entity-base';

/** Derived from the policy matrix: the only values a key may be narrowed to. */
const scopeEnum = z.enum(accessScopes.offered);

const roleBindingSchema = z.object({
  channelType: z.enum(appConfig.channelEntityTypes),
  channelId: validIdSchema,
  organizationId: validIdSchema,
  // A binding carries its channel's role, and a channel may declare roles the organization does not.
  role: z.enum(roles.all),
});

/** One role binding of a service account, the shape the engine and the guards read; stored on the account row. */
export type RoleBinding = z.infer<typeof roleBindingSchema>;

/** The path of one service account in its organization. */
export const serviceAccountParamSchema = tenantOrgParamSchema.extend({ serviceAccountId: validIdSchema });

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
    /** The last request one of the account's API keys or tokens authenticated, to five minutes; null until the first. */
    lastSeenAt: z.string().nullable(),
  })
  .openapi('ServiceAccount', {
    description:
      'An actor that is not a person, in one tenant: API keys run as it, and it holds role bindings like a member holds memberships. An organization admin creates one, for example with Create API key in organization settings.',
    example: mockServiceAccountResponse(),
    'x-tags': schemaTags('data', 'service-accounts', 'cella'),
  });

export const apiKeySchema = createSelectSchema(apiKeysTable)
  .omit({ revokedBy: true })
  .extend({ scopes: z.array(z.enum(accessScopes.all)), createdBy: nullableActorRefSchema })
  .openapi('ApiKey', {
    description:
      'A secret key a service account authenticates with, sent as `Authorization: Bearer` or `x-api-key`. Only its prefix and last four characters are returned after creation; it can expire and be revoked.',
    example: mockApiKeyResponse(),
    'x-tags': schemaTags('data', 'service-accounts', 'cella'),
  });

/** Returned once, at creation or roll: the only time the plaintext key exists outside the caller. */
export const createdApiKeySchema = apiKeySchema
  .extend({ secret: z.string().describe('The plaintext API key; store it now, it is not shown again.') })
  .openapi({ description: 'A newly created API key with its full secret, returned this once only.', example: mockCreatedApiKeyResponse() });

const apiKeyInputSchema = z.object({
  name: validNameSchema,
  /** Mask over the account's bindings: the scopes the key may use, or `all` for every one there is at issue, people included. */
  scopes: z.union([z.literal('all'), z.array(scopeEnum).min(1).max(accessScopes.all.length)]),
  expiresAt: z.string().max(64).pipe(z.iso.datetime()).openapi({ format: 'date-time' }).optional(),
});

/** Roll: the successor of an existing key, with its scopes and expiry. */
const rollApiKeyBodySchema = z.object({
  name: validNameSchema,
  rollFrom: validIdSchema,
  /** Days the rolled key stays valid, long enough to deploy the successor. */
  rollOverlapDays: z.number().int().min(0).max(30).default(7),
});

// A body that names `rollFrom` is a roll whatever else it carries: the roll comes first.
export const createApiKeyBodySchema = z.union([rollApiKeyBodySchema, apiKeyInputSchema]);

export const createServiceAccountBodySchema = z.object({
  name: validNameSchema,
  /** Organization role of the account; capped at the creator's own role. */
  role: z.enum(hierarchy.getRoles('organization')),
  /** One-step "create API key": the first key is issued together with the account. */
  apiKey: apiKeyInputSchema.optional(),
});

export const updateServiceAccountBodySchema = z.object({
  name: validNameSchema.optional(),
  status: z.enum(serviceAccountStatuses).exclude(['pending']).optional(),
});

export const createServiceAccountResponseSchema = z.object({ serviceAccount: serviceAccountSchema, apiKey: createdApiKeySchema.optional() });

export const serviceAccountListQuerySchema = listQuerySchema;

export type CreateServiceAccountInput = z.infer<typeof createServiceAccountBodySchema>;
export type UpdateServiceAccountInput = z.infer<typeof updateServiceAccountBodySchema>;
export type CreateApiKeyInput = z.infer<typeof createApiKeyBodySchema>;
export type ApiKeyInput = z.infer<typeof apiKeyInputSchema>;
export type ServiceAccountListQuery = z.infer<typeof serviceAccountListQuerySchema>;
