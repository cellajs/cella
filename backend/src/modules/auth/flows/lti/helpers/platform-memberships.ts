// review:unreviewed

import { randomUUID } from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { type JWTPayload, SignJWT } from 'jose';
import { AppError } from '#/core/error';
import { maxLength } from '#/db/utils/constraints';
import { type GuardedFetchInit, guardedFetch, isFetchableUrl, parseJson } from '#/lib/guarded-fetch';
import { lisRoleUri, ltiClaims, ltiNrps, ltiTestUserRole } from '#/lib/lti-vocabulary';
import { connectionSigningKey } from '#/modules/auth/flows/lti/helpers/connection-key';
import type { LtiImportIssue } from '#/modules/auth/flows/lti/lti-contexts-db';
import { ltiIdSchema, profileClaim } from '#/modules/auth/flows/lti/lti-schema';
import type { LtiConnection } from '#/modules/connections/connections-db';

/** Tests point `resolve` and `transport` at a fake platform; production leaves both to the guarded fetch. */
export type PlatformFetchOpts = Pick<GuardedFetchInit, 'resolve' | 'transport'>;

/** Fetch options of a member read, and a `signal` that aborts the read, also mid-page. */
export interface ReadLtiMembersOpts extends PlatformFetchOpts {
  signal?: AbortSignal;
}

/** Page size (`limit`): a page of long rows stays under the guarded fetch's size cap. */
const membersPageSize = 50;

/** The most pages one import reads; the platform's later pages stay unread. */
export const maxMembersPages = 40;

/** The most people one import reads: a platform may answer a page with more members than `limit` asks for. */
const maxMembers = maxMembersPages * membersPageSize;

/** How long a client assertion is good for: one token request. */
const assertionLifetimeSeconds = 60;

/**
 * A membership address the guarded fetch takes; a next page must also keep the first page's origin and path.
 * @returns Undefined for any other address.
 */
const trustedMembershipsUrl = (address: string, first?: URL) => {
  if (!isFetchableUrl(address)) return undefined;
  const url = new URL(address);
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
 * A verified launch's NRPS membership address, when its claim offers the version the import reads or names none.
 * Only a launch through the context's connection stores the address.
 */
export const launchMembershipsUrl = (claims: JWTPayload): string | undefined => {
  const claim = namesRoleServiceSchema.safeParse(claims[ltiClaims.namesRoleService]).data;
  if (!claim || (claim.service_versions && ![claim.service_versions].flat().includes(ltiNrps.version))) return undefined;
  return trustedMembershipsUrl(claim.context_memberships_url) && claim.context_memberships_url;
};

const readFailed = (reason: string, connection: LtiConnection) =>
  new AppError(400, 'outbound_request_failed', 'warn', { meta: { reason, connectionId: connection.id } });

type SigningKey = NonNullable<Awaited<ReturnType<typeof connectionSigningKey>>>;

/**
 * A `private_key_jwt` client assertion; its audience is an opaque value, never read as an address.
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

const tokenAnswerSchema = z.object({
  access_token: z
    .string()
    .min(1)
    .max(16 * 1024),
  token_type: z.string().regex(/^bearer$/i),
});

const oauthErrorSchema = z.object({ error: z.string().max(maxLength.field) });

type TokenOutcome = { accessToken: string } | { refusal: LtiImportIssue };

/**
 * A `client_credentials` token for the NRPS scope, or a refusal when the platform answers an OAuth error.
 * @throws AppError 400 `outbound_request_failed` for any other answer, and what `guardedFetch` throws.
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
  const answer = parseJson(response.text);

  const refusal = response.status >= 400 && response.status < 500 && oauthErrorSchema.safeParse(answer).data;
  if (refusal) return { refusal: refusal.error === 'invalid_scope' ? 'scope_not_granted' : 'token_refused' };
  const token = response.status === 200 && tokenAnswerSchema.safeParse(answer).data;
  if (!token) throw readFailed('token_answer', connection);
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

type MembersOutcome = { people: LtiMember[]; issue: 'too_many_members' | 'unreadable_members' | null } | { refusal: LtiImportIssue };

/** Whether a membership address asks for part of the list, by role or by resource link (NRPS 2.0, section 2.4.1). */
export const isFilteredMembershipsUrl = (address: string) => ['role', 'rlid'].some((name) => new URL(address).searchParams.has(name));

const readMemberPages = async (
  connection: LtiConnection,
  signingKey: SigningKey,
  first: URL,
  { signal, ...options }: ReadLtiMembersOpts,
): Promise<MembersOutcome> => {
  const token = await platformToken(connection, signingKey, options);
  if ('refusal' in token) return token;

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

    // A 4xx is the platform's refusal, such as Sakai's 400 for a missing scope; a timeout or a throttle is not.
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) return { refusal: 'members_refused' };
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
    if (!trusted) return { refusal: 'address_refused' };
    page = trusted;
  }
  return { people: [...people.values()], issue: 'too_many_members' };
};

/**
 * The active members of an LTI context by NRPS 2.0, test users and rows that fail validation left out.
 * Every request goes through the guarded fetch, to the membership address a launch of the connection named.
 * @returns The people, with an issue when the read left some out, or the refusal of the key, address, token or list.
 * @throws AppError 400 `outbound_request_failed` for an answer that is neither a page nor a refusal, or no answer.
 */
export const readLtiMembers = async (
  connection: LtiConnection,
  membershipsUrl: string,
  options: ReadLtiMembersOpts = {},
): Promise<MembersOutcome> => {
  const signingKey = await connectionSigningKey(connection);
  if (!signingKey) return { refusal: 'register_again' };
  const first = trustedMembershipsUrl(membershipsUrl);
  if (!first) return { refusal: 'address_refused' };
  return readMemberPages(connection, signingKey, first, options).catch((error: unknown) => {
    // The guarded fetch refuses an address for good, unlike a platform that failed to answer.
    if (error instanceof AppError && error.type === 'outbound_request_refused') return { refusal: 'address_refused' as const };
    throw error;
  });
};
