import type { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { updateStamps } from '#/db/utils/stamps';
import { constraintErrorType } from '#/lib/error';
import { guardedFetch, parseJson, requirePublicHost } from '#/lib/guarded-fetch';
import { canvasMembers, ltiPlatformConfigurationMember } from '#/lib/lti-vocabulary';
import { readHandoffToken, spendHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { mintConnectionKey } from '#/modules/auth/flows/lti/helpers/connection-key';
import type { PlatformFetchOpts } from '#/modules/auth/flows/lti/helpers/platform-fetch';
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

/** The registration runs before any tenant context exists, and connections sit outside RLS. */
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
 * Refuses a configuration address the app would not contact, before any request to the platform.
 * @throws AppError 400 `lti_configuration_address_refused` naming the reason.
 */
const vetConfigurationAddress = async (address: string, options: PlatformFetchOpts) => {
  const refused = (reason: unknown) => new AppError(400, 'lti_configuration_address_refused', 'warn', { meta: { reason: String(reason) } });
  const configurationUrl = URL.canParse(address) ? new URL(address) : null;
  if (!configurationUrl || configurationUrl.hash) throw refused('address');
  await requirePublicHost(address, options.resolve).catch((err) => {
    throw err instanceof AppError ? refused(err.meta?.reason) : err;
  });
  return configurationUrl;
};

const platformUnreachable = (err: unknown) => {
  if (!(err instanceof AppError) || (err.type !== 'outbound_request_failed' && err.type !== 'outbound_request_refused')) return err;
  const reason = String(err.meta?.reason);
  const type = err.type === 'outbound_request_refused' && reason !== 'redirect' ? 'lti_platform_address_refused' : 'lti_platform_unreachable';
  return new AppError(400, type, 'warn', { meta: { reason } });
};

const fetchPlatformConfiguration = async (configurationUrl: URL, options: PlatformFetchOpts) => {
  const response = await guardedFetch(configurationUrl.href, { ...options, headers: { Accept: 'application/json' } });
  if (response.status !== 200) throw invalidConfiguration('status');

  const parsed = ltiPlatformConfigurationSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw invalidConfiguration('members');
  // A configuration served from elsewhere could name any issuer, and the app would trust launches signed in its name.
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
  const refused = (reason: string) =>
    new AppError(400, 'lti_registration_refused', 'warn', { meta: { reason, platformStatus: response.status, issuer: configuration.issuer } });
  if (response.status !== 200 && response.status !== 201) throw refused('status');

  const parsed = ltiRegistrationResponseSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw refused('members');
  return parsed.data;
};

/**
 * Refuses a link whose tenant is gone or holds as many LTI connections as its quota allows.
 * @throws AppError 401 `lti-registration_not_found` for a tenant gone since the link was made, 403
 *   `lti_connection_limit`.
 */
const requireTenantRoom = async (ctx: DbContext, tenantId: string) => {
  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, tenantId) });
  if (!tenant) throw new AppError(401, 'lti-registration_not_found', 'warn');
  await requireLtiConnectionQuota(ctx, tenant);
};

/** The refusal of a client id already taken, else `err`; another tenant's connection that holds it stays unnamed. */
const takenClientIdRefusal = async (err: unknown, { tenantId, issuer, clientId }: { tenantId: string; issuer: string; clientId: string }) => {
  if (constraintErrorType(err) !== 'lti_client_id_taken') return err;
  const holder = await findLtiConnectionByClient(dbCtx, { issuer, clientId });
  if (holder?.tenantId !== tenantId) return new AppError(409, 'lti_client_id_taken', 'warn', { meta: { issuer } });
  return new AppError(409, 'lti_platform_already_connected', 'warn', { meta: { issuer } });
};

/**
 * Registers the app as an LTI tool by Dynamic Registration; the link is spent before any request to the platform.
 * The connection is stored first: a platform such as Brightspace reads its key set during the registration request.
 * @throws AppError 401 `lti-registration_not_found` or `lti-registration_expired`, 400
 *   `lti_configuration_address_refused` with the link left; with the link spent 400 `lti_configuration_invalid`,
 *   `lti_platform_address_refused`, `lti_platform_unreachable`, `lti_platform_unsupported` or
 *   `lti_registration_refused`; 403 `lti_connection_limit`
 *   before the spend and `lti_connection_limit_link_used` after it; 409 `lti_platform_already_connected` or
 *   `lti_client_id_taken` (`takenClientIdRefusal`).
 */
export const registerLtiPlatformOp = async (query: z.infer<typeof ltiRegisterQuerySchema>, options: PlatformFetchOpts = {}) => {
  const kind = 'lti-registration';
  const link = await readHandoffToken({ kind, rawToken: query.link });
  // Without the quota lock, this check only spares the link; the check under the insert's lock decides.
  await requireTenantRoom(dbCtx, link.tenantId);
  const configurationUrl = await vetConfigurationAddress(query.openid_configuration, options);
  await spendHandoffToken({ kind, rawToken: query.link, id: link.id });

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
  const privateJwk = await mintConnectionKey(id);
  await baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    await lockTenantQuota(txCtx, { tenantId: link.tenantId, key: 'ltiConnection' });
    // A failure here means another registration took the last slot, and the link is already spent.
    await requireTenantRoom(txCtx, link.tenantId).catch((err) => {
      if (err instanceof AppError && err.type === 'lti_connection_limit')
        throw new AppError(403, 'lti_connection_limit_link_used', 'info', { meta: err.meta });
      throw err;
    });
    await insertConnection(txCtx, {
      values: {
        id,
        tenantId: link.tenantId,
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
    const taken = { tenantId: link.tenantId, issuer: configuration.issuer, clientId: registration.client_id };
    const connection = await updateConnection(dbCtx, {
      id,
      tenantId: link.tenantId,
      values: {
        clientId: registration.client_id,
        status: 'active',
        ...(link.createdBy && updateStamps(link.createdBy)),
      },
    }).catch(async (err) => {
      throw await takenClientIdRefusal(err, taken);
    });
    if (!connection) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'connection' } });
    log.info('LTI connection registered', { connectionId: id, tenantId: connection.tenantId, issuer: configuration.issuer });
    return connection;
  } catch (error) {
    await deleteConnection(dbCtx, { id, tenantId: link.tenantId });
    throw error;
  }
};
