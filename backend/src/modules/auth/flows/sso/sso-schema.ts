// review status:unreviewed

import { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { oauthProviders } from 'shared/config-builder/types';
import type { Env } from '#/core/context';
import { mockSsoEntryResponse } from '#/modules/auth/auth-mocks';
import { federationKeys } from '#/modules/auth/core/federations/federation-keys';
import { federationRefSchema } from '#/modules/auth/core/federations/federations-schema';
import { connectionStatuses } from '#/modules/connections/connections-db';
import { maxLength, validIdSchema } from '#/schemas';

export const ssoConnectionParamSchema = z.object({ connectionId: validIdSchema });

export const ssoFederationParamSchema = z.object({ federation: z.string().min(1).max(64) });

/** What a tenant's SSO entry page shows before the browser leaves for the federation. */
export const ssoEntrySchema = z
  .object({
    id: z.string(),
    status: z.enum(connectionStatuses).describe('Only `active` signs in; `pending` means the institution has not activated the app yet'),
    federation: federationRefSchema,
    institution: z.object({ name: z.string() }),
    organization: z.object({ id: z.string(), name: z.string(), slug: z.string(), thumbnailUrl: z.string().nullable() }).nullable(),
  })
  .openapi({
    description:
      "The sign-in entry of one institution at one organization: the federation it goes through, the institution, the organization, and whether it is active. Public by the connection's id, which is the link an institution shares.",
    example: mockSsoEntryResponse(),
  });

const oauthFlowKinds = ['auth', 'connect', 'invite', 'verify'] as const;

export const oauthQuerySchema = z.object({ kind: z.enum(oauthFlowKinds).default('auth'), redirectPath: z.string().max(maxLength.url).optional() });

/** The request of a route that starts a round trip. */
export type OAuthStartContext = Context<Env, string, { out: { query: z.infer<typeof oauthQuerySchema> } }>;

/** The state cookie of one round trip; `connectionId` is the institution an SSO start was pinned to. */
export const roundTripSchema = z.object({
  state: z.string(),
  provider: z.enum([...oauthProviders, ...federationKeys]),
  kind: z.enum(oauthFlowKinds).default('auth'),
  redirectPath: z.string().optional(),
  codeVerifier: z.string().optional(),
  nonce: z.string().optional(),
  connectionId: z.string().optional(),
});

export type RoundTrip = z.infer<typeof roundTripSchema>;

/** A provider denial returns `error` and `state` without a `code` (RFC 6749 §4.1.2.1). */
export const oauthCallbackQuerySchema = z.object({
  code: z.string().max(maxLength.url).optional(),
  state: z.string().max(maxLength.field),
  /** The issuer that answered (RFC 9207), which the client compares with the server it sent the browser to. */
  iss: z.string().max(maxLength.url).optional(),
  error: z.string().max(maxLength.field).optional(),
  error_description: z.string().max(maxLength.url).optional(),
  error_uri: z.string().max(maxLength.url).optional(),
});

/** The request of a provider or federation callback. */
export type OAuthCallbackContext = Context<Env, string, { out: { query: z.infer<typeof oauthCallbackQuerySchema> } }>;
