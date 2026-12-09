import { type Attributes, trace } from '@opentelemetry/api';
import type { Context } from 'hono';
import { decodeJwt } from 'jose';
import { appConfig } from 'shared';
import { pageOrganizationHeader } from 'shared/page-organization';
import type { Env } from '#/core/context';
import { type UsageDays, usageDays } from '#/middlewares/active-days';
import type { ProofType } from '#/modules/activities/activities-db';
import { asksForEmbeddedSession, getAuthCookie } from '#/modules/auth/core';
import { bearerJwtFrom } from '#/modules/oauth-server/verify-access-token';
import { apiKeyFrom, parseApiKey } from '#/modules/service-accounts/helpers/api-key';

type Variables = Env['Variables'];

/** Characters of the `User-Agent` header a span keeps; a real browser's stays well below. */
const userAgentMaxLength = 512;

const readMethods = new Set(['GET', 'HEAD']);

/** A read for an organization not its page's; a request without `pageOrganizationHeader` is none. */
const isBackgroundRead = (method: string, pageOrganizationId: string | undefined, organizationId: string): boolean =>
  pageOrganizationId !== undefined && pageOrganizationId !== organizationId && readMethods.has(method);

/** Who a request acts as and where, as the guards set them; a guard that never ran leaves its field unset. */
interface GuardVariables {
  tenant?: Pick<Variables['tenant'], 'id' | 'name' | 'kind'>;
  organization?: Pick<Variables['organization'], 'id' | 'name' | 'timeZone'>;
  user?: Pick<Variables['user'], 'id'>;
  proof?: Pick<NonNullable<Variables['proof']>, 'type'>;
}

/** What a request carried without a verified proof: never an id, a hash or a part of a cookie or key. */
interface Presented {
  /** The kind of proof the request carried that failed or that no guard checked. */
  presented?: ProofType;
  /** The request's browser holds the signed device cookie of an earlier sign-in. */
  knownBrowser?: boolean;
}

/** Whether a bearer JWT names this app's issuer, read without checking its signature. */
const isAppAccessToken = (jwt: string) => {
  try {
    return decodeJwt(jwt).iss === appConfig.oauthUrl;
  } catch {
    return false;
  }
};

/** Reads headers in the order of `carriesMachineProof` and counts only values this app could have made. */
const presentedProof = (ctx: Context<Env>): ProofType | undefined => {
  const key = apiKeyFrom(ctx);
  if (key && parseApiKey(key)) return 'api_key';
  const jwt = bearerJwtFrom(ctx);
  if (jwt && isAppAccessToken(jwt)) return 'access_token';
  if (asksForEmbeddedSession(ctx) && getAuthCookie(ctx, 'embedded-browser-key')) return 'session';
  if (getAuthCookie(ctx, 'session')) return 'session';
  return undefined;
};

/** Span attributes of who a request acts as and where, for a monitor's counts; a user appears by opaque id alone. */
export const requestSpanAttributes = ({
  tenant,
  organization,
  user,
  proof,
  presented,
  knownBrowser,
  background,
  userAgent,
  usage,
}: GuardVariables & Presented & { background?: boolean; userAgent?: string; usage?: UsageDays }): Attributes => ({
  ...(tenant && { 'tenant.id': tenant.id, 'tenant.name': tenant.name, 'tenant.kind': tenant.kind }),
  ...(organization && { 'organization.id': organization.id, 'organization.name': organization.name }),
  ...(organization?.timeZone && { 'organization.timezone': organization.timeZone }),
  ...(user && { 'user.id': user.id }),
  ...(proof && { 'proof.type': proof.type }),
  ...(presented && { 'proof.presented': presented }),
  ...(knownBrowser && { 'request.known_browser': true }),
  ...(background && { 'request.background': true }),
  ...(userAgent && { 'user_agent.original': userAgent.slice(0, userAgentMaxLength) }),
  ...(usage && { 'usage.day': usage.day }),
  ...(usage?.previousDay && { 'usage.previous_day': usage.previousDay }),
  ...(usage?.previousProjectDay && { 'usage.previous_project_day': usage.previousProjectDay }),
});

/**
 * Sets the request's attributes on its server span after `next()`, when `ctx.res` holds the status the client gets.
 * A span that records nothing stamps no active day: a day the monitor never received cannot count as a day before.
 * @param at - When the request started, which picks its day.
 */
export const setRequestSpanAttributes = async (ctx: Context<Env>, at: Date): Promise<void> => {
  const span = trace.getActiveSpan();
  if (!span?.isRecording()) return;

  const { tenant, organization, user, proof }: GuardVariables = ctx.var;
  const background = !!organization && isBackgroundRead(ctx.req.method, ctx.req.header(pageOrganizationHeader), organization.id);
  const usage = organization && tenant && (await usageDays({ tenant, organization, user, proof, status: ctx.res.status, background }, at));
  // Cookies are read only for a request no proof verified: each read costs an HMAC per secret.
  const presented: Presented = proof ? {} : { presented: presentedProof(ctx), knownBrowser: !!getAuthCookie(ctx, 'device-id') };
  const userAgent = ctx.req.header('user-agent');
  span.setAttributes(requestSpanAttributes({ tenant, organization, user, proof, ...presented, background, userAgent, usage }));
};
