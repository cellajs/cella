// review status:unreviewed

import type { AccessScope } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { ltiNrps, ltiToolConfigurationMember } from '#/lib/lti-vocabulary';
import { spendHandoffToken } from '#/modules/auth/core';
import { ltiClaimsSupported, ltiMessageTypes } from '#/modules/lti-platform/helpers/platform-offer';
import { insertLtiToolRegistration } from '#/modules/lti-platform/lti-platform-queries';
import { type LtiToolConfig, type LtiToolRegistrationRequest, ltiToolRegistrationRequestSchema } from '#/modules/lti-platform/lti-platform-schema';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { log } from '#/utils/logger';

const metadataInvalid = (member: string) => new AppError(400, 'lti_tool_metadata_invalid', 'warn', { meta: { member } });

/**
 * The request's addresses may lie on any host: an admin approves the origins of its launch addresses and key set.
 * @throws AppError 400 `lti_tool_metadata_invalid` naming the first member refused.
 */
const parseRegistrationRequest = (body: unknown) => {
  const parsed = ltiToolRegistrationRequestSchema.safeParse(body);
  if (!parsed.success) throw metadataInvalid(parsed.error.issues[0]?.path.map(String).join('.') || 'body');
  const request = parsed.data;
  const config = request[ltiToolConfigurationMember];

  const messages = config.messages.filter(({ type }) => ltiMessageTypes.includes(type));
  const { client_uri, tos_uri, policy_uri } = request;
  const claims = config.claims.filter((claim) => ltiClaimsSupported.includes(claim));
  const recorded: LtiToolConfig = { ...config, messages, claims, client_uri, tos_uri, policy_uri };
  const asksMembers = request.grant_types.includes('client_credentials') && !!request.scope?.split(' ').includes(ltiNrps.scope);
  const requestedScopes: AccessScope[] = asksMembers ? [ltiNrps.accessScope] : [];
  return { request, recorded, requestedScopes };
};

interface RecordedRegistration {
  request: LtiToolRegistrationRequest;
  recorded: LtiToolConfig;
  requestedScopes: AccessScope[];
}

/** The recorded registration (Dynamic Registration 3.6.1), with the installation as its LTI deployment. */
const registrationResponse = ({ request, recorded, requestedScopes }: RecordedRegistration, clientId: string, deploymentId: string) => {
  const { client_uri, tos_uri, policy_uri, ...ltiConfig } = recorded;
  return {
    client_id: clientId,
    application_type: request.application_type,
    grant_types: requestedScopes.length ? ['implicit', 'client_credentials'] : ['implicit'],
    ...(requestedScopes.length > 0 && { scope: ltiNrps.scope }),
    response_types: ['id_token'],
    redirect_uris: request.redirect_uris,
    initiate_login_uri: request.initiate_login_uri,
    client_name: request.client_name,
    jwks_uri: request.jwks_uri,
    ...(request.logo_uri && { logo_uri: request.logo_uri }),
    ...(client_uri && { client_uri }),
    ...(tos_uri && { tos_uri }),
    ...(policy_uri && { policy_uri }),
    token_endpoint_auth_method: request.token_endpoint_auth_method,
    id_token_signed_response_alg: 'RS256',
    [ltiToolConfigurationMember]: { ...ltiConfig, deployment_id: deploymentId },
  };
};

/**
 * Registers an LTI tool by Dynamic Registration in one transaction: a refused request leaves the token unspent.
 * Of two requests presenting the same token, only one registers.
 * @throws AppError 401 `lti-tool-registration_not_found` or `lti-tool-registration_expired`, also when the tenant no
 *   longer holds its organization; 400 `lti_tool_metadata_invalid`.
 */
export async function registerLtiToolOp({ registrationToken, body }: { registrationToken: string; body: unknown }) {
  return baseDb.transaction(async (tx) => {
    const txCtx = { var: { db: tx } };
    const token = await spendHandoffToken(txCtx, { kind: 'lti-tool-registration', rawToken: registrationToken });
    const registration = parseRegistrationRequest(body);
    const { request, recorded, requestedScopes } = registration;
    const organization = await findOrganizationByTenant(txCtx, { tenantId: token.tenantId });
    if (!organization) throw new AppError(401, 'lti-tool-registration_not_found', 'warn', { meta: { tokenId: token.id } });

    const clientId = generateId();
    const installation = await insertLtiToolRegistration(txCtx, {
      organizationId: organization.id,
      client: {
        id: clientId,
        tenantId: token.tenantId,
        name: request.client_name,
        redirectUris: request.redirect_uris,
        logoUri: request.logo_uri,
        jwksUri: request.jwks_uri,
        initiateLoginUri: request.initiate_login_uri,
        ltiToolConfig: recorded,
        requestedScopes,
        createdBy: token.createdBy,
      },
    });

    log.info('LTI tool registered', { clientId, installationId: installation.id, tenantId: token.tenantId, domain: recorded.domain });
    return registrationResponse(registration, clientId, installation.id);
  });
}
