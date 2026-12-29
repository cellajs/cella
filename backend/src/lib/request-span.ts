// review:unreviewed

import { type Attributes, trace } from '@opentelemetry/api';
import { decodeJwt } from 'jose';
import { appConfig } from 'shared';
import type { Env, GuardVariables, RequestContext } from '#/core/context';
import { type UsageDays, usageDays } from '#/middlewares/active-days';
import type { ProofType } from '#/modules/activities/activities-db';
import { asksForEmbeddedSession, getAuthCookie } from '#/modules/auth/core';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { apiKeyFrom, parseApiKey } from '#/modules/service-accounts/helpers/api-key';

/** Characters of the `User-Agent` header a span keeps; a real browser's stays well below. */
const userAgentMaxLength = 512;

const readMethods = new Set(['GET', 'HEAD']);

/**
 * A read for an organization other than its page's, by the `/@<slug>` path in its `Referer`.
 * A `Referer` that is missing or cut to its origin counts as the person's read: retention ends an organization nobody was active in.
 */
export const isBackgroundRead = (
  method: string,
  referer: string | undefined,
  { id, slug }: Pick<GuardVariables['organization'], 'id' | 'slug'>,
): boolean => {
  const firstSegment = URL.parse(referer ?? '')
    ?.pathname.toLowerCase()
    .split('/')[1];
  if (!firstSegment || !readMethods.has(method)) return false;
  return firstSegment !== `@${slug}` && firstSegment !== `@${id}`;
};

/** Who a request acts as and where, as the guards set them; a guard that never ran leaves its field unset. */
interface ActingAs {
  organizationId?: string;
  tenant?: Pick<GuardVariables['tenant'], 'kind'>;
  organization?: Pick<GuardVariables['organization'], 'id' | 'name' | 'timeZone'> & {
    membership: Pick<NonNullable<GuardVariables['organization']['membership']>, 'role'> | null;
  };
  user?: Pick<GuardVariables['user'], 'id'>;
  proof?: Pick<NonNullable<Env['Variables']['proof']>, 'type'>;
}

/** What a request carried without a verified proof: never an id, a hash or a part of a cookie or key. */
interface Presented {
  /** The kind of proof the request carried that failed or that no guard checked. */
  presented?: ProofType;
  /** The request's browser holds the signed device cookie of an earlier sign-in. */
  fromKnownBrowser?: boolean;
}

/** Whether a bearer JWT specifies this app's issuer (checked without verifying its signature). */
const isAppAccessToken = (jwt: string) => {
  try {
    return decodeJwt(jwt).iss === appConfig.oauthUrl;
  } catch {
    return false;
  }
};

/** Reads headers in the order of `carriesMachineProof` and counts only values this app could have made. */
const presentedProof = (ctx: RequestContext): ProofType | undefined => {
  const key = apiKeyFrom(ctx);
  if (key && parseApiKey(key)) return 'api_key';
  const jwt = bearerJwtFrom(ctx);
  if (jwt && isAppAccessToken(jwt)) return 'access_token';
  if (asksForEmbeddedSession(ctx) && getAuthCookie(ctx, 'embedded-browser-key')) return 'session';
  if (getAuthCookie(ctx, 'session')) return 'session';
  return undefined;
};

/** Span attributes of a request's rejection: a monitor counts it by its type, whatever the span's status. */
export const rejectionSpanAttributes = (rejection: Env['Variables']['rejection']): Attributes => ({
  ...(rejection && { 'rejection.type': rejection.type, 'rejection.status': rejection.status }),
  ...(rejection?.reason && { 'rejection.reason': rejection.reason }),
});

/**
 * Span attributes of a request's id, who it acts as and where, and its rejection, for a monitor's counts; a user appears
 * by opaque id, with the role they hold in the organization.
 */
export const requestSpanAttributes = ({
  requestId,
  organizationId,
  tenant,
  organization,
  user,
  systemAdmin,
  proof,
  presented,
  fromKnownBrowser,
  background,
  userAgent,
  usage,
  rejection,
}: ActingAs &
  Presented & {
    /** The id the response's `X-Request-Id` header holds. */
    requestId: string;
    /** The session's user holds the system role, also while a step-up withholds it. */
    systemAdmin?: boolean;
    background?: boolean;
    userAgent?: string;
    usage?: Omit<UsageDays, 'day'>;
    rejection?: Env['Variables']['rejection'];
  }): Attributes => ({
  'request.id': requestId,
  ...(organizationId && { 'organization.id': organizationId }),
  ...(tenant && { 'tenant.kind': tenant.kind }),
  ...(organization && { 'organization.name': organization.name }),
  ...(organization?.timeZone && { 'organization.timezone': organization.timeZone }),
  ...(user && { 'user.id': user.id }),
  // OpenTelemetry's `user.roles` lists the roles a user holds: here the organization's alone.
  ...(organization?.membership && { 'user.roles': [organization.membership.role] }),
  ...(systemAdmin && { 'user.system_admin': true }),
  ...(proof && { 'proof.type': proof.type }),
  ...(presented && { 'proof.presented': presented }),
  ...(fromKnownBrowser && { 'request.known_browser': true }),
  ...(background && { 'request.background': true }),
  ...(userAgent && { 'user_agent.original': userAgent.slice(0, userAgentMaxLength) }),
  ...(usage?.previousDay && { 'usage.previous_day': usage.previousDay }),
  ...(usage?.previousProjectDay && { 'usage.previous_project_day': usage.previousProjectDay }),
  ...rejectionSpanAttributes(rejection),
});

/**
 * Sets the request's attributes on its server span after `next()`, when `ctx.res` holds the status the client gets.
 * A span that records nothing stamps no active day: a day the monitor never received cannot count as a day before.
 * @param at - When the request started, which picks its day.
 */
export const setRequestSpanAttributes = (ctx: RequestContext, at: Date): void => {
  const span = trace.getActiveSpan();
  if (!span?.isRecording()) return;

  const { organizationId, tenant, organization, user, proof }: ActingAs & { organization?: Pick<GuardVariables['organization'], 'slug'> } = ctx.var;
  const background = !!organization && isBackgroundRead(ctx.req.method, ctx.req.header('referer'), organization);
  // A rejection behind a redirect counts by its own status: it is no usage and stamps no active day.
  const { rejection, isSystemAdmin, systemRoleStepUpMethods } = ctx.var;
  const status = rejection?.status ?? ctx.res.status;
  const usage = organization && tenant && usageDays({ tenant, organization, user, proof, status, background }, at);
  // Cookies are read only for a request no proof verified: each read costs an HMAC per secret.
  const presented: Presented = proof ? {} : { presented: presentedProof(ctx), fromKnownBrowser: !!getAuthCookie(ctx, 'device-id') };
  const userAgent = ctx.req.header('user-agent');
  // A system admin works in an organization as its member: the mark tells a support visit from a customer's admin.
  const systemAdmin = isSystemAdmin || !!systemRoleStepUpMethods;
  const { requestId } = ctx.var;
  span.setAttributes(
    requestSpanAttributes({
      requestId,
      organizationId,
      tenant,
      organization,
      user,
      systemAdmin,
      proof,
      ...presented,
      background,
      userAgent,
      usage,
      rejection,
    }),
  );
};
