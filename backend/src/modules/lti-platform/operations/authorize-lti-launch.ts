// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { env } from '#/env';
import { ltiClaims, ltiNrps, ltiPreloadParam } from '#/lib/lti-vocabulary';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { spendHandoffToken } from '#/modules/auth/core';
import { linkContext, ltiTabBlockReason } from '#/modules/lti-platform/helpers/context-channel';
import { signLtiIdToken } from '#/modules/lti-platform/helpers/id-token';
import {
  launchCustom,
  launchNamesRoleService,
  launchOrigins,
  launchTargetLinkUri,
  readLaunchHint,
} from '#/modules/lti-platform/helpers/launch-message';
import { ltiLaunchRoles } from '#/modules/lti-platform/helpers/lti-roles';
import { ltiIssuerUrl, releasedClaims } from '#/modules/lti-platform/helpers/platform-offer';
import { findLtiLaunchTarget, findLtiRegistration, type LaunchTarget } from '#/modules/lti-platform/lti-platform-queries';
import { readAsLauncher } from '#/modules/lti-platform/operations/start-lti-launch';
import { findServedUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

const requestParam = z.string().max(maxLength.url).optional();

/** LTI OIDC authentication request params (1EdTech Security Framework 5.1.1.2). */
const authenticationRequestSchema = z.object({
  scope: requestParam,
  response_type: requestParam,
  response_mode: requestParam,
  prompt: requestParam,
  client_id: requestParam,
  redirect_uri: requestParam,
  login_hint: requestParam,
  lti_message_hint: requestParam,
  nonce: requestParam,
  state: requestParam,
  resubmitted: requestParam,
});

type AuthenticationRequest = z.infer<typeof authenticationRequestSchema>;

/** OIDC authentication error posted back to the registered `redirect_uri` (OIDC Core 3.1.2.6). */
class LaunchError extends Error {
  readonly error: string;
  readonly description: string;
  /** Internal detail logged server-side and omitted from the LTI tool response. */
  readonly reason: string;

  constructor(error: string, description: string, reason = description) {
    super(description);
    this.error = error;
    this.description = description;
    this.reason = reason;
  }
}

/** Shared error description for missing launch records and missing sessions to prevent session probing. */
const noLaunchMatches = 'no launch matches the hints';

/** Validates OIDC launch params in section 5.1.1.2 order before reading the launch record. */
const requireValidAuthenticationRequest = (request: AuthenticationRequest) => {
  if (!request.scope?.split(' ').includes('openid')) throw new LaunchError('invalid_scope', 'scope must be openid');
  if (request.response_type !== 'id_token') throw new LaunchError('unsupported_response_type', 'response_type must be id_token');
  if (request.response_mode !== 'form_post') throw new LaunchError('invalid_request', 'response_mode must be form_post');
  if (!request.nonce) throw new LaunchError('invalid_request', 'nonce is required');
  if (request.prompt !== 'none') throw new LaunchError('invalid_request', 'prompt must be none');
  const { login_hint: loginHint, lti_message_hint: messageHint } = request;
  if (!loginHint || !messageHint || !isUuid(loginHint)) throw new LaunchError('login_required', noLaunchMatches);
  return { nonce: request.nonce, loginHint, ...readLaunchHint(messageHint) };
};

interface LaunchRecordRef {
  loginHint: string;
  rawToken: string;
  clientId: string;
  sessionId: string;
}

/** Consumes the launch handoff token only for the originating session. */
const spendLaunchRecord = async ({ loginHint, rawToken, clientId, sessionId }: LaunchRecordRef) => {
  const record = await spendHandoffToken(dbCtx, { kind: 'lti-launch', rawToken, id: loginHint, sessionId }).catch((err) => {
    if (err instanceof AppError && err.status === 401) return null;
    throw err;
  });
  const target = record?.ltiResourceLinkId ? await findLtiLaunchTarget(dbCtx, { resourceLinkId: record.ltiResourceLinkId }) : undefined;
  if (!record?.createdBy || !target || target.client.id !== clientId || target.resourceLink.organizationId !== record.organizationId) {
    throw new LaunchError('login_required', noLaunchMatches);
  }
  return { personId: record.createdBy, target };
};

/** Re-verifies tab availability and caller authorization at launch time. */
const requireLaunchAllowed = async ({ personId, target }: { personId: string; target: LaunchTarget }) => {
  const { resourceLink } = target;
  const archivedChannelIds = await loadArchivedChannelIds(dbCtx, resourceLink.organizationId);
  const blockReason = ltiTabBlockReason({ ...target, link: resourceLink, archivedChannelIds });
  if (blockReason === 'lti_installation_not_active') throw new LaunchError('unauthorized_client', 'the installation is not active');
  if (blockReason) throw new LaunchError('access_denied', `the tab does not open: ${blockReason}`);

  const person = await findServedUserById(dbCtx, { id: personId });
  const launcher =
    person &&
    (await readAsLauncher(personId, resourceLink).catch((err) => {
      if (err instanceof AppError && err.status === 404) return null;
      throw err;
    }));
  if (!person || !launcher) throw new LaunchError('access_denied', 'the person may not open the tab');
  return { person, ...launcher };
};

/** Builds LTI 1.3 resource link launch claims (sections 5.3 and 5.4); timestamps are added during signing. */
const launchClaims = async ({ nonce, target, personId, preload }: { nonce: string; target: LaunchTarget; personId: string; preload: boolean }) => {
  const { account, installation, client, resourceLink } = target;
  const { person, memberships, channel } = await requireLaunchAllowed({ personId, target });

  const context = linkContext(resourceLink);
  const roles = ltiLaunchRoles({ personId, memberships, link: resourceLink, channel });
  const custom = { ...launchCustom(client), ...(preload && { [ltiPreloadParam]: 'true' }) };
  const readsMembers = installation.grantedScopes.includes(ltiNrps.accessScope);

  return {
    iss: appConfig.oauthUrl,
    aud: client.id,
    azp: client.id,
    sub: personId,
    nonce,
    ...releasedClaims(installation.releasedFields, client.ltiToolConfig.claims, person),
    [ltiClaims.messageType]: 'LtiResourceLinkRequest',
    [ltiClaims.version]: '1.3.0',
    [ltiClaims.deploymentId]: account.id,
    [ltiClaims.targetLinkUri]: launchTargetLinkUri(client),
    [ltiClaims.resourceLink]: { id: resourceLink.id, title: client.name },
    [ltiClaims.roles]: roles,
    ...(context && {
      [ltiClaims.context]: { id: channel.id, label: channel.slug, title: channel.name, type: context.types },
    }),
    ...(Object.keys(custom).length && { [ltiClaims.custom]: custom }),
    [ltiClaims.launchPresentation]: { document_target: 'iframe', locale: person.languageCode },
    [ltiClaims.toolPlatform]: {
      guid: resourceLink.organizationId,
      name: appConfig.name,
      product_family_code: appConfig.slug,
      version: env.RELEASE_SHA,
    },
    ...(context && readsMembers && { [ltiClaims.namesRoleService]: launchNamesRoleService(resourceLink, context) }),
  };
};

/** Returns a same-origin self-submitting form to attach the session cookie after a cross-site navigation. */
const resubmission = (request: AuthenticationRequest) => {
  const action = ltiIssuerUrl('authorization');
  const fields = Object.fromEntries(Object.entries(request).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));
  return { action, fields: { ...fields, resubmitted: '1' }, formOrigins: [new URL(action).origin] };
};

/**
 * Handles the LTI OIDC authorization endpoint (1EdTech Security Framework 5.1.1), returning form-post fields for the signed ID token or OIDC error.
 * Re-posts once from the app origin when the session cookie is absent; signs only for the initiating session.
 * @throws AppError 400 `lti_launch_rejected` when `client_id` is unknown or `redirect_uri` is unregistered.
 */
export async function authorizeLtiLaunchOp(params: Record<string, unknown>, sessionId: string | null) {
  const parsed = authenticationRequestSchema.safeParse(params);
  const request = parsed.success ? parsed.data : undefined;
  const registration = request?.client_id ? await findLtiRegistration(dbCtx, { clientId: request.client_id }) : undefined;
  const redirectUri = request?.redirect_uri;
  if (!request || !registration || !redirectUri || !registration.redirectUris.includes(redirectUri)) {
    // Include offered clientId and redirectUri in error metadata for tool troubleshooting.
    throw new AppError(400, 'lti_launch_rejected', 'warn', { meta: { clientId: request?.client_id ?? null, redirectUri: redirectUri ?? null } });
  }

  // Allow form-action CSP targets across all origins registered by the LTI tool.
  const formResponse = (fields: Record<string, string>) => ({
    action: redirectUri,
    fields: { ...fields, ...(request.state && { state: request.state }) },
    formOrigins: launchOrigins(registration),
  });

  try {
    const { nonce, loginHint, rawToken, preload } = requireValidAuthenticationRequest(request);
    if (!sessionId) {
      if (request.resubmitted) throw new LaunchError('login_required', noLaunchMatches, 'no session in this browser');
      return resubmission(request);
    }
    const { personId, target } = await spendLaunchRecord({ loginHint, rawToken, clientId: registration.id, sessionId });
    const idToken = await signLtiIdToken(await launchClaims({ nonce, target, personId, preload }));
    log.info('LTI launch', { clientId: registration.id, resourceLinkId: target.resourceLink.id, installationId: target.account.id, preload });
    return formResponse({ id_token: idToken });
  } catch (err) {
    if (!(err instanceof LaunchError)) throw err;
    log.warn('LTI launch rejected', { clientId: registration.id, error: err.error, reason: err.reason });
    return formResponse({ error: err.error, error_description: err.description });
  }
}
