// review:unreviewed

import { randomUUID } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { type JWTPayload, SignJWT } from 'jose';
import { parseJson } from 'shared/utils/parse-json';
import { AppError } from '#/core/app-error';
import { maxLength } from '#/db/utils/constraints';
import { type GuardedFetchInit, guardedFetch, isFetchableUrl } from '#/lib/guarded-fetch';
import { lisRoleUri, ltiClaims, ltiNrps, ltiTestUserRole } from '#/lib/lti-vocabulary';
import { connectionSigningKey, type SigningKey } from '#/modules/auth/flows/lti/helpers/connection-key';
import type { LtiImportIssue } from '#/modules/auth/flows/lti/lti-contexts-db';
import { ltiIdSchema, profileClaim } from '#/modules/auth/flows/lti/lti-schema';
import type { LtiConnection } from '#/modules/connections/connections-db';

/** Tests point `resolve` and `transport` at a fake platform; production delegates both to `guardedFetch`. */
export type PlatformFetchOpts = Pick<GuardedFetchInit, 'resolve' | 'transport'>;

/** Fetch options of a member read, and a `signal` that aborts the read, also mid-page. */
export interface ReadLtiMembersOpts extends PlatformFetchOpts {
  signal?: AbortSignal;
}

/** Page size (`limit`): a page of long rows stays under the guarded fetch's size cap. */
const membersPageSize = 50;

/** The most pages one import reads; the platform's later pages stay unread. */
export const maxMembersPages = 40;

/** Maximum members read per import: a platform may return more members per page than `limit` requests. */
const maxMembers = maxMembersPages * membersPageSize;

/** How long a client assertion is good for: one token request. */
const assertionLifetimeSeconds = 60;

/**
 * A membership URL the guarded fetch takes; a next page must also keep the first page's origin and path.
 * @returns Undefined for any other URL.
 */
const trustedMembershipsUrl = (href: string, first?: URL) => {
  if (!isFetchableUrl(href)) return undefined;
  const url = new URL(href);
  if (url.hash || (first && (url.origin !== first.origin || url.pathname !== first.pathname))) return undefined;
  return url;
};

const serviceVersionSchema = z.string().max(maxLength.field);

/** A launch's NRPS claim (NRPS 2.0, section 3.6.1.1); a single version reads as a list of one. */
const namesRoleServiceSchema = z.object({
  context_memberships_url: z.string().max(maxLength.url),
  service_versions: z.union([serviceVersionSchema, z.array(serviceVersionSchema).max(20)]).optional(),
});

/**
 * Returns a verified launch's NRPS membership URL when its claim includes the supported version or omits versions.
 * Only a launch through the context's connection stores the URL.
 */
export const launchMembershipsUrl = (claims: JWTPayload): string | undefined => {
  const claim = namesRoleServiceSchema.safeParse(claims[ltiClaims.namesRoleService]).data;
  if (!claim || (claim.service_versions && ![claim.service_versions].flat().includes(ltiNrps.version))) return undefined;
  return trustedMembershipsUrl(claim.context_memberships_url) && claim.context_memberships_url;
};

const readFailed = (reason: string, connection: LtiConnection) =>
  new AppError(400, 'outbound_request_failed', 'warn', { meta: { reason, connectionId: connection.id } });

/**
 * A `private_key_jwt` client assertion; its audience is an opaque value, never read as a URL.
 * The audience goes as an array of one (Security Framework 1.1, section 4.1.1), which Canvas and Moodle take.
 */
const signClientAssertion = ({ clientId, config }: LtiConnection, { kid, key }: SigningKey) =>
  new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience([config.authorizationServer ?? config.tokenEndpoint])
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${assertionLifetimeSeconds}s`)
    .sign(key);

const tokenResponseSchema = z.object({
  access_token: z
    .string()
    .min(1)
    .max(16 * 1024),
  token_type: z.string().regex(/^bearer$/i),
});

const oauthErrorSchema = z.object({ error: z.string().max(maxLength.field) });

type TokenOutcome = { accessToken: string } | { rejection: LtiImportIssue };

/**
 * Requests a `client_credentials` token for the NRPS scope, or returns a rejection when the platform returns an OAuth error.
 * @throws AppError 400 `outbound_request_failed` for any other response, and errors thrown by `guardedFetch`.
 */
const platformToken = async (connection: LtiConnection, signingKey: SigningKey, options: PlatformFetchOpts): Promise<TokenOutcome> => {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion: await signClientAssertion(connection, signingKey),
    scope: ltiNrps.scope,
  });
  const response = await guardedFetch(connection.config.tokenEndpoint, {
    ...options,
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const responseBody = parseJson(response.text);

  const rejection = response.status >= 400 && response.status < 500 && oauthErrorSchema.safeParse(responseBody).data;
  if (rejection) return { rejection: rejection.error === 'invalid_scope' ? 'scope_not_granted' : 'token_rejected' };
  const token = response.status === 200 && tokenResponseSchema.safeParse(responseBody).data;
  if (!token) throw readFailed('token_response', connection);
  return { accessToken: token.access_token };
};

/** A member of a membership container (NRPS 2.0, section 2.2); NRPS and Sakai send a role by its short name. */
const memberSchema = z.object({
  user_id: ltiIdSchema,
  roles: z
    .array(z.string().max(maxLength.url))
    .max(100)
    .transform((roles) => roles.map(lisRoleUri)),
  /** NRPS reads an absent status as `Active`. */
  status: z.string().max(maxLength.field).optional(),
  name: profileClaim,
  given_name: profileClaim,
  family_name: profileClaim,
  email: profileClaim,
});

export type LtiMember = z.infer<typeof memberSchema>;

const membershipContainerSchema = z.object({ members: z.array(z.unknown()) });

/** A `Link` header's `rel="next"` target (RFC 8288), resolved against `page`; undefined without one. */
const nextLink = (header: string | null, page: URL) => {
  for (const [, target, params] of (header ?? '').matchAll(/<([^>]*)>([^,]*)/g)) {
    const rel = /;\s*rel\s*=\s*"?([^";]*)"?/i.exec(params)?.[1];
    if (rel?.toLowerCase().split(/\s+/).includes('next') && URL.canParse(target, page)) return new URL(target, page).href;
  }
  return undefined;
};

type MembersOutcome = { people: LtiMember[]; issue: 'too_many_members' | 'unreadable_members' | null } | { rejection: LtiImportIssue };

/** Whether a membership address asks for part of the list, by role or by resource link (NRPS 2.0, section 2.4.1). */
export const isFilteredMembershipsUrl = (url: string) => ['role', 'rlid'].some((name) => new URL(url).searchParams.has(name));

const readMemberPages = async (
  connection: LtiConnection,
  signingKey: SigningKey,
  first: URL,
  { signal, ...options }: ReadLtiMembersOpts,
): Promise<MembersOutcome> => {
  const token = await platformToken(connection, signingKey, options);
  if ('rejection' in token) return token;

  const people = new Map<string, LtiMember>();
  let unreadable = false;
  let page = new URL(first);
  page.searchParams.set('limit', String(membersPageSize));
  for (let pages = 0; pages < maxMembersPages; ) {
    signal?.throwIfAborted();
    const response = await guardedFetch(page.href, {
      ...options,
      headers: { Accept: ltiNrps.mediaType, Authorization: `Bearer ${token.accessToken}` },
      signal,
    });

    // A 4xx is a platform rejection (such as Sakai's 400 for a missing scope); timeouts and rate limits are not.
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)
      return { rejection: 'members_rejected' };
    const container = response.status === 200 && membershipContainerSchema.safeParse(parseJson(response.text)).data;
    if (!container) throw readFailed('members_page', connection);

    for (const row of container.members) {
      const member = memberSchema.safeParse(row).data;
      if (!member) unreadable = true;
      if (!member || member.roles.includes(ltiTestUserRole) || (member.status ?? 'Active') !== 'Active') continue;
      if (people.size >= maxMembers && !people.has(member.user_id)) return { people: [...people.values()], issue: 'too_many_members' };
      people.set(member.user_id, member);
    }
    pages += 1;
    const next = nextLink(response.headers.get('Link'), page);
    if (!next) return { people: [...people.values()], issue: unreadable ? 'unreadable_members' : null };
    const trusted = trustedMembershipsUrl(next, first);
    if (!trusted) return { rejection: 'address_rejected' };
    page = trusted;
  }
  return { people: [...people.values()], issue: 'too_many_members' };
};

/**
 * Fetches active members of an LTI context via NRPS 2.0, excluding test users and rows that fail validation.
 * All requests go through `guardedFetch` using the membership URL provided by a launch on this connection.
 * @returns Members with an issue if truncated or skipped, or a rejection for the key, URL, access token, or list.
 * @throws AppError 400 `outbound_request_failed` for an unexpected response or no response.
 */
export const fetchLtiMembers = async (
  connection: LtiConnection,
  membershipsUrl: string,
  options: ReadLtiMembersOpts = {},
): Promise<MembersOutcome> => {
  const signingKey = await connectionSigningKey(connection);
  if (!signingKey) return { rejection: 'register_again' };
  const first = trustedMembershipsUrl(membershipsUrl);
  if (!first) return { rejection: 'address_rejected' };
  return readMemberPages(connection, signingKey, first, options).catch((error: unknown) => {
    // `guardedFetch` permanently rejects disallowed URLs, unlike a platform that failed to respond.
    if (error instanceof AppError && error.type === 'outbound_request_rejected') return { rejection: 'address_rejected' as const };
    throw error;
  });
};
