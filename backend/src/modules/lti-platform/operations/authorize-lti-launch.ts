// review:unreviewed

import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { env } from '#/env';
import { ltiClaims, ltiNrps } from '#/lib/lti-vocabulary';
import { loadArchivedChannelIds } from '#/middlewares/guard/archived-channels-cache';
import { spendHandoffToken } from '#/modules/auth/core';
import { linkContext, ltiTabRefusal } from '#/modules/lti-platform/helpers/context-channel';
import { signLtiIdToken } from '#/modules/lti-platform/helpers/id-token';
import { launchCustom, launchNamesRoleService, launchOrigins, launchTargetLinkUri } from '#/modules/lti-platform/helpers/launch-message';
import { ltiLaunchRoles } from '#/modules/lti-platform/helpers/lti-roles';
import { ltiIssuerUrl, releasedClaims } from '#/modules/lti-platform/helpers/platform-offer';
import { findLtiLaunchTarget, findLtiRegistration } from '#/modules/lti-platform/lti-platform-queries';
import { readAsLauncher } from '#/modules/lti-platform/operations/start-lti-launch';
import { findServedUserById } from '#/modules/user/user-queries';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

const requestParam = z.string().max(maxLength.url).optional();

/** A launch's OIDC authentication request (1EdTech Security Framework 5.1.1.2); `resubmission` adds `resubmitted`. */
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

/** An error the launch posts back to the registered `redirect_uri` (OpenID Connect Core, section 3.1.2.6). */
class LaunchError extends Error {
  readonly error: string;
  readonly description: string;
  /** Logged, never sent: it may say more than the LTI tool may hear. */
  readonly reason: string;

  constructor(error: string, description: string, reason = description) {
    super(description);
    this.error = error;
    this.description = description;
    this.reason = reason;
  }
}

/** Sent alike for no matching record and no session: a client never learns whether a visitor is signed in. */
const noLaunchMatches = 'no launch matches the hints';

/** The section 5.1.1.2 checks in the spec's order; they run before the launch record is read. */
const requireValidAuthenticationRequest = (request: AuthenticationRequest) => {
  if (!request.scope?.split(' ').includes('openid')) throw new LaunchError('invalid_scope', 'scope must be openid');
  if (request.response_type !== 'id_token') throw new LaunchError('unsupported_response_type', 'response_type must be id_token');
  if (request.response_mode !== 'form_post') throw new LaunchError('invalid_request', 'response_mode must be form_post');
  if (!request.nonce) throw new LaunchError('invalid_request', 'nonce is required');
  if (request.prompt !== 'none') throw new LaunchError('invalid_request', 'prompt must be none');
  const { login_hint: loginHint, lti_message_hint: messageHint } = request;
  if (!loginHint || !messageHint || !isUuid(loginHint)) throw new LaunchError('login_required', noLaunchMatches);
  return { nonce: request.nonce, loginHint, messageHint };
};

interface LaunchRecordRef {
  loginHint: string;
  messageHint: string;
  clientId: string;
  sessionId: string;
}

/** Spends the launch record only for the session that started it; for another session the record stays unspent. */
const spendLaunchRecord = async ({ loginHint, messageHint, clientId, sessionId }: LaunchRecordRef) => {
  const record = await spendHandoffToken(dbCtx, { kind: 'lti-launch', rawToken: messageHint, id: loginHint, sessionId }).catch((err) => {
    if (err instanceof AppError && err.status === 401) return null;
    throw err;
  });
  const target = record?.ltiResourceLinkId ? await findLtiLaunchTarget(dbCtx, { resourceLinkId: record.ltiResourceLinkId }) : undefined;
  if (!record?.createdBy || !target || target.client.id !== clientId || target.resourceLink.tenantId !== record.tenantId) {
    throw new LaunchError('login_required', noLaunchMatches);
  }
  return { personId: record.createdBy, target };
};

type LaunchTarget = NonNullable<Awaited<ReturnType<typeof findLtiLaunchTarget>>>;

/** Checks again at launch time that the tab opens and that the person may open it. */
const requireLaunchAllowed = async ({ personId, target }: { personId: string; target: LaunchTarget }) => {
  const { resourceLink } = target;
  const { tenantId, organizationId } = resourceLink;
  const archivedChannelIds = await loadArchivedChannelIds(dbCtx, { tenantId, organizationId });
  const refusal = ltiTabRefusal({ ...target, link: resourceLink, archivedChannelIds });
  if (refusal === 'lti_installation_not_active') throw new LaunchError('unauthorized_client', 'the installation is not active');
  if (refusal) throw new LaunchError('access_denied', `the tab does not open: ${refusal}`);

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

/** The claims of a resource link launch (LTI Core 1.3, sections 5.3 and 5.4); the signer adds the times. */
const launchClaims = async ({ nonce, target, personId }: { nonce: string; target: LaunchTarget; personId: string }) => {
  const { account, installation, client, resourceLink } = target;
  const { person, memberships, channel } = await requireLaunchAllowed({ personId, target });

  const context = linkContext(resourceLink);
  const roles = ltiLaunchRoles({ personId, memberships, link: resourceLink, channel });
  const custom = launchCustom(client);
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
    [ltiClaims.toolPlatform]: { guid: resourceLink.tenantId, name: appConfig.name, product_family_code: appConfig.slug, version: env.RELEASE_SHA },
    ...(context && readsMembers && { [ltiClaims.namesRoleService]: launchNamesRoleService(resourceLink, context) }),
  };
};

/** Posts the request again from the app's origin: a navigation another site starts carries no session cookie. */
const resubmission = (request: AuthenticationRequest) => {
  const action = ltiIssuerUrl('authorization');
  const fields = Object.fromEntries(Object.entries(request).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));
  return { action, fields: { ...fields, resubmitted: '1' }, formOrigins: [new URL(action).origin] };
};

/**
 * The launch endpoint (1EdTech Security Framework 5.1.1): answers a page that posts the ID token to the LTI tool.
 * It signs only for the browser session that started the launch (section 5.1.1.3).
 * A request without a session cookie gets the `resubmission` page once, then fails with `login_required`.
 * A refusal goes back to `redirect_uri` as an error with its `state`, save the 400 no address of the LTI tool may hear.
 * @param sessionId - The app session the request presents, null without one.
 * @throws AppError 400 `lti_launch_refused` for a request without a known LTI `client_id` or with a `redirect_uri`
 *   that client did not register, refused in place.
 */
export async function authorizeLtiLaunchOp(params: Record<string, unknown>, sessionId: string | null) {
  const parsed = authenticationRequestSchema.safeParse(params);
  const request = parsed.success ? parsed.data : undefined;
  const registration = request?.client_id ? await findLtiRegistration(dbCtx, { clientId: request.client_id }) : undefined;
  const redirectUri = request?.redirect_uri;
  if (!request || !registration || !redirectUri || !registration.redirectUris.includes(redirectUri)) {
    // An LTI tool's admin reads which address was offered: commonly a target with a query its library sent as is.
    throw new AppError(400, 'lti_launch_refused', 'warn', { meta: { clientId: request?.client_id ?? null, redirectUri: redirectUri ?? null } });
  }

  // The LTI tool's endpoint may redirect to any address of its own that it registered.
  const answer = (fields: Record<string, string>) => ({
    action: redirectUri,
    fields: { ...fields, ...(request.state && { state: request.state }) },
    formOrigins: launchOrigins(registration),
  });

  try {
    const { nonce, loginHint, messageHint } = requireValidAuthenticationRequest(request);
    if (!sessionId) {
      if (request.resubmitted) throw new LaunchError('login_required', noLaunchMatches, 'no session in this browser');
      return resubmission(request);
    }
    const { personId, target } = await spendLaunchRecord({ loginHint, messageHint, clientId: registration.id, sessionId });
    const idToken = await signLtiIdToken(await launchClaims({ nonce, target, personId }));
    log.info('LTI launch', { clientId: registration.id, resourceLinkId: target.resourceLink.id, installationId: target.account.id });
    return answer({ id_token: idToken });
  } catch (err) {
    if (!(err instanceof LaunchError)) throw err;
    log.warn('LTI launch refused', { clientId: registration.id, error: err.error, reason: err.reason });
    return answer({ error: err.error, error_description: err.description });
  }
}
