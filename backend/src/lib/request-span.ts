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

/**
 * Whether a request is a read its browser made on its own: one for an organization other than its page's, by
 * `pageOrganizationHeader`. A request without the header is none: a server's, or a browser's while its page loads.
 */
export const isBackgroundRead = (method: string, pageOrganizationId: string | undefined, organizationId: string): boolean =>
  pageOrganizationId !== undefined && pageOrganizationId !== organizationId && readMethods.has(method);

/** The request variables the guards set of who a request acts as and where; a guard that never ran leaves its field unset. */
interface RequestScope {
  tenant?: Pick<Variables['tenant'], 'id' | 'name' | 'kind'>;
  organization?: Pick<Variables['organization'], 'id' | 'name' | 'timeZone'>;
  user?: Pick<Variables['user'], 'id'>;
  proof?: Pick<NonNullable<Variables['proof']>, 'type'>;
}

/** What a request carried without a verified proof: never an id, a hash or a part of a cookie or key. */
interface Presented {
  /** The kind of proof it carried that failed or no guard checked. */
  presented?: ProofType;
  /** Its browser holds the signed device cookie of an earlier sign-in. */
  knownBrowser?: boolean;
}

/** Whether a bearer JWT names this app's authorization server as its issuer, read without its signature. */
const isOwnAccessToken = (jwt: string) => {
  try {
    return decodeJwt(jwt).iss === appConfig.oauthUrl;
  } catch {
    return false;
  }
};

/**
 * The kind of proof a request carried, in the order the CSRF check reads its headers (`carriesMachineProof`), each
 * only as this app would have made it: an API key whose checksum holds, a bearer JWT of this app's issuer, an embedded
 * session with its partition's browser key, then a session cookie whose MAC holds. A scanner's made-up value presents
 * nothing.
 */
const presentedProof = (ctx: Context<Env>): ProofType | undefined => {
  const key = apiKeyFrom(ctx);
  if (key && parseApiKey(key)) return 'api_key';
  const jwt = bearerJwtFrom(ctx);
  if (jwt && isOwnAccessToken(jwt)) return 'access_token';
  if (asksForEmbeddedSession(ctx) && getAuthCookie(ctx, 'embedded-browser-key')) return 'session';
  if (getAuthCookie(ctx, 'session')) return 'session';
  return undefined;
};

/**
 * Who a request acts as and where, as its span's attributes, for a monitor's usage per organization and users-affected
 * counts, with the caller's `User-Agent` and the days the request counts on. A request no proof verified names the kind
 * it presented and a known browser, and a read the browser made on its own says so. The user is its opaque id alone; a
 * field no guard set adds no attribute. Each day before comes when the app knows it: absent means unknown, `none` no day.
 */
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
}: RequestScope & Presented & { background?: boolean; userAgent?: string; usage?: UsageDays }): Attributes => ({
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
 * Sets the request's attributes on the active span, which inside the tracing middleware's `next` is the request's
 * server span. A span that records nothing stamps no active day: a day the monitor never received is no day before.
 * It runs after `next()`, when `ctx.res` is the response the client gets, the error handler's included. Its status is
 * the one the tracing middleware records.
 * @param at - When the request started, which picks its day.
 */
export const setRequestSpanAttributes = async (ctx: Context<Env>, at: Date): Promise<void> => {
  const span = trace.getActiveSpan();
  if (!span?.isRecording()) return;

  const { tenant, organization, user, proof }: RequestScope = ctx.var;
  const background = !!organization && isBackgroundRead(ctx.req.method, ctx.req.header(pageOrganizationHeader), organization.id);
  const usage = organization && tenant && (await usageDays({ tenant, organization, user, proof, status: ctx.res.status, background }, at));
  // Only a request no proof verified reads its cookies, each read an HMAC per secret.
  const presented: Presented = proof ? {} : { presented: presentedProof(ctx), knownBrowser: !!getAuthCookie(ctx, 'device-id') };
  const userAgent = ctx.req.header('user-agent');
  span.setAttributes(requestSpanAttributes({ tenant, organization, user, proof, ...presented, background, userAgent, usage }));
};
