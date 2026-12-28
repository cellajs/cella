// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { parseJson } from 'shared/utils/parse-json';
import { AppError } from '#/core/app-error';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { constraintErrorType } from '#/lib/error-handler';
import { guardedFetch, requirePublicHost } from '#/lib/guarded-fetch';
import { canvasMembers, ltiPlatformConfigurationMember } from '#/lib/lti-vocabulary';
import { requireHandoffToken, spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { generateConnectionKey } from '#/modules/auth/flows/lti/helpers/connection-key';
import type { PlatformFetchOpts } from '#/modules/auth/flows/lti/helpers/platform-memberships';
import { ltiRegistrationRequest } from '#/modules/auth/flows/lti/helpers/registration-request';
import {
  type LtiPlatformConfiguration,
  ltiPlatformConfigurationSchema,
  type ltiRegisterQuerySchema,
  ltiRegistrationResponseSchema,
} from '#/modules/auth/flows/lti/lti-schema';
import { deleteConnection, findLtiConnectionByClient, insertConnection, updateConnection } from '#/modules/connections/connections-queries';
import type { LtiConnectionConfig } from '#/modules/connections/connections-schema';
import { requireLtiConnectionQuota } from '#/modules/connections/operations/require-lti-connection-quota';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { log } from '#/utils/logger';

/** Registration runs before any transaction sets a tenant, and connections sit outside RLS. */
const dbCtx = { var: { db: baseDb } };

const invalidConfiguration = (reason: string) => new AppError(400, 'lti_configuration_invalid', 'warn', { meta: { reason } });

/** The app signs its client assertions with RS256 keys, and a launch is an RS256 ID token. */
const supportsLtiTool = (configuration: LtiPlatformConfiguration) =>
  configuration.token_endpoint_auth_methods_supported.includes('private_key_jwt') &&
  configuration.token_endpoint_auth_signing_alg_values_supported.includes('RS256') &&
  configuration.id_token_signing_alg_values_supported.includes('RS256') &&
  configuration.response_types_supported.includes('id_token');

const isUnder = (url: URL, base: URL) => {
  const basePath = base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`;
  return url.origin === base.origin && url.pathname.startsWith(basePath);
};

/**
 * Rejects a disallowed configuration URL before making any outbound request.
 * @throws AppError 400 `lti_configuration_address_rejected` with the reason in `meta.reason`.
 */
const vetConfigurationUrl = async (href: string, options: PlatformFetchOpts) => {
  const addressRejected = (reason: unknown) => new AppError(400, 'lti_configuration_address_rejected', 'warn', { meta: { reason: String(reason) } });
  const configurationUrl = URL.canParse(href) ? new URL(href) : null;
  if (!configurationUrl || configurationUrl.hash) throw addressRejected('address');
  await requirePublicHost(href, options.resolve).catch((err) => {
    throw err instanceof AppError ? addressRejected(err.meta?.reason) : err;
  });
  return configurationUrl;
};

const platformUnreachable = (err: unknown) => {
  if (!(err instanceof AppError) || (err.type !== 'outbound_request_failed' && err.type !== 'outbound_request_rejected')) return err;
  const reason = String(err.meta?.reason);
  const type = err.type === 'outbound_request_rejected' && reason !== 'redirect' ? 'lti_platform_address_rejected' : 'lti_platform_unreachable';
  return new AppError(400, type, 'warn', { meta: { reason } });
};

const fetchPlatformConfiguration = async (configurationUrl: URL, options: PlatformFetchOpts) => {
  const response = await guardedFetch(configurationUrl.href, { ...options, headers: { Accept: 'application/json' } });
  if (response.status !== 200) throw invalidConfiguration('status');

  const parsed = ltiPlatformConfigurationSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw invalidConfiguration('members');
  // A configuration served from elsewhere could claim any issuer, letting it forge launches for that issuer.
  if (!isUnder(configurationUrl, new URL(parsed.data.issuer))) throw invalidConfiguration('issuer');
  if (!supportsLtiTool(parsed.data)) throw new AppError(400, 'lti_platform_unsupported', 'warn', { meta: { issuer: parsed.data.issuer } });
  return parsed.data;
};

interface RegistrationCall {
  configuration: LtiPlatformConfiguration;
  connectionId: string;
  registrationToken: string | undefined;
}

const registerAtPlatform = async ({ configuration, connectionId, registrationToken }: RegistrationCall, options: PlatformFetchOpts) => {
  const response = await guardedFetch(configuration.registration_endpoint, {
    ...options,
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(registrationToken ? { Authorization: `Bearer ${registrationToken}` } : {}),
    },
    body: JSON.stringify(ltiRegistrationRequest(connectionId, configuration[ltiPlatformConfigurationMember].product_family_code)),
  });
  const registrationRejected = (reason: string) =>
    new AppError(400, 'lti_registration_rejected', 'warn', { meta: { reason, platformStatus: response.status, issuer: configuration.issuer } });
  if (response.status !== 200 && response.status !== 201) throw registrationRejected('status');

  const parsed = ltiRegistrationResponseSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw registrationRejected('members');
  return parsed.data;
};

/**
 * Rejects a link whose tenant is deleted or has reached its LTI connection quota.
 * @throws AppError 401 `lti-registration_not_found` for a tenant gone since the link was made, 403
 *   `lti_connection_limit_reached`.
 */
const requireTenantRoom = async (ctx: DbContext, organizationId: string) => {
  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, organizationId) });
  if (!tenant) throw new AppError(401, 'lti-registration_not_found', 'warn');
  await requireLtiConnectionQuota(ctx, tenant);
};

/** Returns a 409 error when the client id is already taken, else `err`; hides other organizations' connections. */
const takenClientIdRejection = async (
  err: unknown,
  { organizationId, issuer, clientId }: { organizationId: string; issuer: string; clientId: string },
) => {
  if (constraintErrorType(err) !== 'lti_client_id_taken') return err;
  const holder = await findLtiConnectionByClient(dbCtx, { issuer, clientId });
  if (holder?.organizationId !== organizationId) return new AppError(409, 'lti_client_id_taken', 'warn', { meta: { issuer } });
  return new AppError(409, 'lti_platform_already_connected', 'warn', { meta: { issuer } });
};

/**
 * Registers the app as an LTI tool by Dynamic Registration; the link is spent before any request to the platform.
 * The connection is stored first: a platform such as Brightspace reads its key set during the registration request.
 * @throws AppError 401 `lti-registration_not_found` or `lti-registration_expired`, 400
 *   `lti_configuration_address_rejected` with the link left; with the link spent 400 `lti_configuration_invalid`,
 *   `lti_platform_address_rejected`, `lti_platform_unreachable`, `lti_platform_unsupported` or
 *   `lti_registration_rejected`; 403 `lti_connection_limit_reached`
 *   before the spend and `lti_connection_limit_reached_link_used` after it; 409 `lti_platform_already_connected` or
 *   `lti_client_id_taken` (`takenClientIdRejection`).
 */
export const registerLtiPlatformOp = async (query: z.infer<typeof ltiRegisterQuerySchema>, options: PlatformFetchOpts = {}) => {
  const kind = 'lti-registration';
  const link = await requireHandoffToken({ kind, rawToken: query.link });
  // Without the quota lock, this check only spares the link; the check under the insert's lock decides.
  await requireTenantRoom(dbCtx, link.organizationId);
  const configurationUrl = await vetConfigurationUrl(query.openid_configuration, options);
  await spendHandoffToken(dbCtx, { kind, rawToken: query.link, id: link.id });

  const configuration = await fetchPlatformConfiguration(configurationUrl, options).catch((err) => {
    throw platformUnreachable(err);
  });
  const platform = configuration[ltiPlatformConfigurationMember];
  const accountDomain = platform[canvasMembers.accountDomain];
  const id = generateId();
  const config: LtiConnectionConfig = {
    authorizationEndpoint: configuration.authorization_endpoint,
    tokenEndpoint: configuration.token_endpoint,
    ...(configuration.authorization_server ? { authorizationServer: configuration.authorization_server } : {}),
    jwksUri: configuration.jwks_uri,
    ...(accountDomain && { pageOrigin: `https://${accountDomain}` }),
    productFamilyCode: platform.product_family_code,
    version: platform.version,
  };
  const privateJwk = await generateConnectionKey(id);
  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await lockTenantQuota(txCtx, { organizationId: link.organizationId, key: 'ltiConnection' });
    // A failure here means another registration took the last slot, and the link is already spent.
    await requireTenantRoom(txCtx, link.organizationId).catch((err) => {
      if (err instanceof AppError && err.type === 'lti_connection_limit_reached')
        throw new AppError(403, 'lti_connection_limit_reached_link_used', 'info', { meta: err.meta });
      throw err;
    });
    await insertConnection(txCtx, {
      values: {
        id,
        organizationId: link.organizationId,
        kind: 'lti',
        issuer: configuration.issuer,
        name: new URL(configuration.issuer).host,
        status: 'pending',
        config,
        privateJwk,
        createdBy: link.createdBy,
      },
    });
  });

  try {
    const registration = await registerAtPlatform({ configuration, connectionId: id, registrationToken: query.registration_token }, options).catch(
      (err) => {
        throw platformUnreachable(err);
      },
    );
    const taken = { organizationId: link.organizationId, issuer: configuration.issuer, clientId: registration.client_id };
    const connection = await updateConnection(dbCtx, {
      id,
      organizationId: link.organizationId,
      values: { clientId: registration.client_id, status: 'active' },
      by: link.createdBy,
    }).catch(async (err) => {
      throw await takenClientIdRejection(err, taken);
    });
    if (!connection) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
    log.info('LTI connection registered', { connectionId: id, organizationId: connection.organizationId, issuer: configuration.issuer });
    return connection;
  } catch (error) {
    await deleteConnection(dbCtx, { id, organizationId: link.organizationId });
    throw error;
  }
};
