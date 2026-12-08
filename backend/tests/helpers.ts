import type { z } from '@hono/zod-openapi';
import { and, eq, like } from 'drizzle-orm';
import { invokeToken, redeemLinkToken } from 'sdk';
import { appConfig, type EntityRole, type TenantKind, type TokenKind } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { expect, onTestFinished, vi } from 'vitest';
import { baseDb as db, getAdminDb } from '#/db/db';
import { env } from '#/env';
import { mailer } from '#/lib/mailer';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { mockPastIsoDate } from '#/mocks';
import { authCookieName, type CookieName, sealAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { type SessionKind, sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import type { AuthStrategy, StepUpProof } from '#/modules/auth/core/strategies';
import type { HeldLinkKind } from '#/modules/auth/core/tokens/token-policies';
import { type InsertTokenModel, tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { passkeysTable } from '#/modules/auth/flows/passkeys/passkeys-db';
import { generateTOTP } from '#/modules/auth/flows/totps/helpers/totp-core';
import { encryptTotpSecret } from '#/modules/auth/flows/totps/helpers/totp-secret-encryption';
import { totpsTable } from '#/modules/auth/flows/totps/totps-db';
import { type InsertMembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import { type OrganizationModel, organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { type InsertIdentityModel, identitiesTable } from '#/modules/user/identities-db';
import { type UserModel, usersTable } from '#/modules/user/user-db';
import { mockEmail, mockUser } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { apiErrorSchema } from '#/schemas';
import { decodeBase32 } from '#/utils/base32';
import { hashToken, newHashedToken } from '#/utils/hash-token';
import { adminRole, defaultHeaders, overrideConfig } from './fixtures';
import { softwarePasskey } from './software-passkey';
import { createAppClient } from './test-client';

export type ErrorResponse = z.infer<typeof apiErrorSchema>;

/**
 * The admin connection, past RLS: tests arrange and assert rows under RLS on it, so a runtime_role run of the suite
 * sees every row its own `db` would hide.
 */
export const adminDb = getAdminDb('test setup');

/** What a request left the test: the raw response, an SDK result, or a local helper's status and parsed body. */
type Answer = Response | { response: Response; error?: unknown } | { status: number; body?: unknown };

/**
 * Asserts the app refused with exactly this status and error type, in one comparison so a failure shows both. A raw
 * response's body is read from a clone, so the test can still read it. A raw response is told by its shape: a
 * `fetch` answer is no instance of the `Response` the node server installs globally.
 */
export async function expectRefusal(answer: Answer, status: number, type: string, label?: string) {
  const unreadable = () => undefined;
  const [actual, body] =
    'response' in answer
      ? [answer.response.status, answer.error]
      : 'clone' in answer
        ? [answer.status, await answer.clone().json().catch(unreadable)]
        : [answer.status, answer.body];
  expect({ status: actual, type: (body as { type?: unknown } | undefined)?.type }, label).toEqual({ status, type });
}

/** Every mail the app handed the mailer in this test, one per recipient, in the order sent. */
export const sentMails = () =>
  vi.mocked(mailer.sendEmails).mock.calls.flatMap(([template, statics, recipients]) =>
    recipients.map((recipient) => ({
      template,
      statics: statics as Record<string, unknown>,
      recipient: recipient as Record<string, unknown> & { email: string },
    })),
  );

export const mailsTo = (email: string) => sentMails().filter(({ recipient }) => recipient.email === email);

/**
 * Waits for mail that goes out after the answer, which a loaded runner hands the mailer later than the one second
 * `vi.waitFor` allows by default.
 */
export const waitForMail = (assert: () => void) => vi.waitFor(assert, { timeout: 10_000 });

/** Sends this test's mail through the real Brevo path, whose next request fails as an unreachable Brevo does. */
export const failNextMailSend = () => {
  onTestFinished(overrideConfig(env, { BREVO_API_KEY: 'test-brevo-key' }));
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError('fetch failed'));
};

/**
 * Ends the window of every bucket under `keyPrefix`, as the time running out would. A mail cap keeps its buckets in the
 * worker's database across tests and runs, so a test that mails an address twice, or counts a shared ceiling, starts here.
 */
export const endRateLimitWindows = (keyPrefix: string) => adminDb.delete(rateLimitsTable).where(like(rateLimitsTable.key, `${keyPrefix}:%`));

/**
 * The link `key` names in the last mail, or the last one to `email`, as a static prop (`magicLinkUrl`) or a recipient
 * field (`inviteLink`), and the raw token at its end.
 */
export function mailedLink(key: string, email?: string) {
  const last = (email ? mailsTo(email) : sentMails()).at(-1);
  const url = last?.statics[key] ?? last?.recipient[key];
  if (typeof url !== 'string') throw new Error(`The last mail carries no ${key}`);
  const token = url.split('/').at(-1) ?? '';
  expect(token, url).not.toBe('');
  return { url, token };
}

/** The parts of an error answer that come from the refusal itself, without the per-request id, release, path and time. */
export const refusalOf = ({
  instance: _instance,
  version: _version,
  path: _path,
  method: _method,
  timestamp: _timestamp,
  ...refusal
}: ErrorResponse) => refusal;

const problemMembers = new Set(Object.keys(apiErrorSchema.shape));

/** The extension members of an error answer: the `meta` its `AppError` was thrown with. */
export const membersOf = (error: unknown) =>
  Object.fromEntries(Object.entries((error ?? {}) as ErrorResponse).filter(([member]) => !problemMembers.has(member)));

/**
 * A request past the SDK from a browser holding `cookie`, its answer read as raw JSON: the SDK's response parsing would
 * hide a field the schema does not declare.
 */
export async function rawJsonRequest(path: string, cookie: string, init: { method?: string; body?: unknown } = {}) {
  const { baseApp } = await import('#/routes');
  const response = await baseApp.request(path, {
    method: init.method,
    headers: { ...defaultHeaders, Cookie: cookie },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  return { status: response.status, body: await response.json() };
}

/** The path of every key, at any depth of `body`, that `names` holds. */
export function keysNamed(body: unknown, names: readonly string[], path = 'body'): string[] {
  if (Array.isArray(body)) return body.flatMap((item, index) => keysNamed(item, names, `${path}[${index}]`));
  if (body === null || typeof body !== 'object') return [];
  return Object.entries(body).flatMap(([key, value]) => [
    ...(names.includes(key) ? [`${path}.${key}`] : []),
    ...keysNamed(value, names, `${path}.${key}`),
  ]);
}

/** A second-factor challenge for `user`, as a first factor leaves it; returns the raw value its cookie carries. */
/** A live MFA challenge for the user, as a sign-in with `authStrategy` issues it. */
export async function createMfaToken(user: { id: string; email: string }, authStrategy: AuthStrategy = 'magic') {
  return (await insertTestToken('confirm-mfa', user, { expiresInMs: 10 * 60 * 1000, authStrategy })).raw;
}

/** The Base32 authenticator secret `createTotpUser` stores. */
export const testTotpSecret = 'JBSWY3DPEHPK3PXP';

/** The authenticator code for `secret` in the time step `stepsAhead` steps from now (0: the current code). */
export const totpCode = (secret = testTotpSecret, stepsAhead = 0) => {
  const { intervalInSeconds, digits } = appConfig.totp;
  const now = Math.floor(Date.now() / 1000);
  return generateTOTP(decodeBase32(secret), intervalInSeconds, digits, now + stepsAhead * intervalInSeconds);
};

/** The current code with its first digit changed. */
export const wrongTotpCode = (secret = testTotpSecret) => totpCode(secret).replace(/^./, (digit) => String((Number(digit) + 5) % 10));

export async function createTotpUser(email: string) {
  const user = await createTestUser(email);
  await db.insert(totpsTable).values({ userId: user.id, secret: encryptTotpSecret(testTotpSecret), createdAt: mockPastIsoDate() });
  await enableMFAForUser(user.id);
  return user;
}

/** A user with a verified email address. */
export async function createTestUser(email: string) {
  const userRecord = mockUser({ email });
  const [user] = await insertUsers({ var: { db } }, { users: [userRecord] });
  await db.insert(emailsTable).values(mockEmail(user));
  return user;
}

export async function getUserByEmail(email: string): Promise<UserModel[]> {
  return await db.select().from(usersTable).where(eq(usersTable.email, email));
}

export async function enableMFAForUser(userId: string) {
  await db.update(usersTable).set({ mfaRequired: true }).where(eq(usersTable.id, userId));
}

/**
 * A user with the `admin` system role and a passkey: the role counts only for an account with a second factor, and a
 * session `createTestSession` makes counts as a passkey sign-in within the step-up window, which every write asks for.
 */
export async function createSystemAdminUser(email: string) {
  const user = await createTestUser(email);

  // system_roles is admin-only (read-only grant + admin-only write trigger for runtime_role).
  await getAdminDb('test setup').insert(systemRolesTable).values({ id: user.id, userId: user.id, role: 'admin', createdAt: mockPastIsoDate() });
  await insertPasskey(user);

  return user;
}

/**
 * A software passkey registered to `user` as a registration stores it: its row id, and the authenticator that answers
 * challenges for it. `counter` is the signature counter the row starts from.
 */
export async function insertPasskey(user: { id: string }, { counter = 0 } = {}) {
  const authenticator = softwarePasskey();
  const [{ id }] = await db
    .insert(passkeysTable)
    .values({
      userId: user.id,
      credentialId: authenticator.credentialId,
      publicKey: authenticator.publicKey,
      counter,
      nameOnDevice: 'Test device',
      deviceType: 'desktop',
    })
    .returning({ id: passkeysTable.id });
  return { id, ...authenticator };
}

export async function createOrganizationAdminUser(
  email: string,
  organizationId?: string,
  role: EntityRole = adminRole,
  tenantId = 'test01', // Default test tenant
) {
  const user = await createTestUser(email);
  await insertOrgMembership(user.id, { id: organizationId || '', tenantId }, { role, displayOrder: 1, createdAt: mockPastIsoDate() });
  return user;
}

/** Makes `userId` a member of `organization` by its own hand; `columns` give the role, menu order and any other column. */
export const insertOrgMembership = (
  userId: string,
  organization: { id: string; tenantId: string },
  columns: Pick<InsertMembershipModel, 'displayOrder' | 'role'> & Partial<InsertMembershipModel>,
) =>
  db.insert(membershipsTable).values({
    id: generateId(),
    userId,
    channelId: organization.id,
    organizationId: organization.id,
    tenantId: organization.tenantId,
    channelType: 'organization',
    createdBy: userId,
    ...columns,
  });

export async function parseResponse<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

/** The tenant is created first; the FK constraint requires it. A demo tenant ends a day later. */
export async function createTestOrganization(
  overrides?: Partial<ReturnType<typeof mockOrganization>>,
  tenantKind: TenantKind = 'live',
): Promise<OrganizationModel> {
  const expiresAt = tenantKind === 'demo' ? new Date(Date.now() + 86_400_000).toISOString() : null;
  const [tenant] = await db.insert(tenantsTable).values({ name: 'Test Tenant', kind: tenantKind, expiresAt }).returning();

  const orgData = mockOrganization();
  const [organization] = await db
    .insert(organizationsTable)
    .values({ ...orgData, ...overrides, tenantId: tenant.id })
    .returning();

  return organization;
}

interface TestSessionOpts {
  kind?: SessionKind;
  authStrategy?: AuthStrategy;
  /** Backdates the session's creation, e.g. past the step-up window. */
  ageMs?: number;
  expiresInMs?: number;
  /** Stamps the session stepped up by this proof at its creation, as an MFA completion does, with its step-up cookie. */
  steppedUpVia?: StepUpProof;
  /** The SSO connection a federation sign-in came through. */
  connectionId?: string;
}

/**
 * Inserts a session row as a sign-in stores it: the random token goes in the cookie, the row keeps its hash. Returns
 * the row id, the token and the signed `Cookie` pair that presents it.
 */
export async function insertTestSession(
  user: { id: string },
  { kind = 'regular', authStrategy = 'passkey', ageMs = 0, expiresInMs = 7 * 24 * 60 * 60 * 1000, steppedUpVia, connectionId }: TestSessionOpts = {},
) {
  const { raw: token, hash: secretHash } = newHashedToken();
  const stepUp = steppedUpVia ? newHashedToken() : null;
  const id = generateId();
  const createdAt = new Date(Date.now() - ageMs).toISOString();

  await db.insert(sessionsTable).values({
    id,
    secretHash,
    userId: user.id,
    kind,
    authStrategy,
    createdAt,
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
    connectionId,
    steppedUpAt: steppedUpVia ? createdAt : null,
    steppedUpVia: steppedUpVia ?? null,
    steppedUpSecretHash: stepUp?.hash ?? null,
  });

  // A sign-in that starts stepped up also sets the step-up cookie its stamp counts with.
  const cookies = [authCookie('session', token, 7 * 24 * 60 * 60), ...(stepUp ? [authCookie('session-step-up', stepUp.raw)] : [])];
  return { id, token, cookie: cookies.join('; ') };
}

/** Inserts a session row and returns the cookie string for test requests. */
export async function createTestSession(user: { id: string }, opts?: TestSessionOpts) {
  return (await insertTestSession(user, opts)).cookie;
}

/** Every session row of a user, the ended ones included. */
export const sessionsOf = (userId: string) => db.select().from(sessionsTable).where(eq(sessionsTable.userId, userId));

export const sessionRow = async (id: string) => (await db.select().from(sessionsTable).where(eq(sessionsTable.id, id)).limit(1))[0];

interface TestTokenOpts extends Partial<InsertTokenModel> {
  /** From now; negative for a token that already expired. Default 15 minutes, a magic link's lifetime. */
  expiresInMs?: number;
  /** Stamps the row as a link opened in a browser that holds this single-use value, as opening it does. */
  openedWith?: string;
}

/**
 * Inserts a token row as issuing stores it: the raw value goes in the link or cookie, the row keeps its hash. The row
 * names `owner`'s address, and its account too when `owner` has an id. Returns the row and the raw value.
 */
export async function insertTestToken(
  kind: TokenKind,
  owner: { id?: string | null; email: string },
  { expiresInMs = 15 * 60 * 1000, openedWith, ...columns }: TestTokenOpts = {},
) {
  const raw = nanoid(40);
  const [row] = await db
    .insert(tokensTable)
    .values({
      kind,
      secretHash: hashToken(raw),
      email: owner.email,
      userId: owner.id ?? null,
      createdBy: owner.id ?? null,
      expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
      ...(openedWith && { redeemedAt: new Date().toISOString(), singleUseToken: hashToken(openedWith) }),
      ...columns,
    })
    .returning();
  return { raw, row };
}

export const tokenRow = async (id: string) => (await db.select().from(tokensTable).where(eq(tokensTable.id, id)))[0];

/** The row of `kind` a raw token value names, found by its hash as the server finds it; undefined once it is spent. */
export const tokenRowOf = async (kind: TokenKind, raw: string) =>
  (
    await db
      .select()
      .from(tokensTable)
      .where(and(eq(tokensTable.kind, kind), eq(tokensTable.secretHash, hashToken(raw))))
  )[0];

/** A `Cookie` header pair for an auth cookie, signed like the app signs it (every mode signs). */
export function authCookie(name: CookieName, content: string, maxAgeSeconds = 60 * 60) {
  return `${authCookieName(name)}=${encodeURIComponent(sealAuthCookie(name, content, maxAgeSeconds))}`;
}

/** One Set-Cookie line (or `Cookie` pair) as a browser reads it: a past expiry or an empty value leaves no cookie. */
const readSetCookie = (line: string) => {
  const [pair, ...attributes] = line.split(';');
  const index = pair.indexOf('=');
  const name = index > 0 ? pair.slice(0, index).trim() : '';
  const value = pair.slice(index + 1).trim();
  const removed = !value || attributes.some((attribute) => /^\s*(max-age=0|expires=.*1970)/i.test(attribute));
  return { name, pair: `${name}=${value}`, line, removed };
};

/** The last Set-Cookie line a response sent for the auth cookie `name`, which is the one the browser keeps. */
const lastSetCookie = (response: Response, name: CookieName) =>
  response.headers
    .getSetCookie()
    .map(readSetCookie)
    .filter((cookie) => cookie.name === authCookieName(name))
    .at(-1);

/** What a response did to the auth cookie `name`: `set` it, `cleared` it, or left it alone (undefined). */
export function cookieChange(response: Response, name: CookieName): 'set' | 'cleared' | undefined {
  const cookie = lastSetCookie(response, name);
  if (!cookie) return undefined;
  return cookie.removed ? 'cleared' : 'set';
}

/** The `name` cookie a response set, as its whole Set-Cookie line and the `Cookie` pair; throws when it set none. */
export function setCookieOf(response: Response, name: CookieName) {
  const cookie = lastSetCookie(response, name);
  if (!cookie || cookie.removed) throw new Error(`The response set no ${name} cookie`);
  return cookie;
}

export const setCookiePair = (response: Response, name: CookieName) => setCookieOf(response, name).pair;

/**
 * One browser's cookies, path-blind (the server never minds receiving extras): each Set-Cookie line replaces the pair
 * of its name, and a cookie a response removes leaves the jar, as it leaves a browser.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>();
  /** Each initial entry is a `Cookie` header: one pair, or several joined by `; `. */
  constructor(initial: string[] = []) {
    for (const header of initial) this.add(header);
  }
  /** Puts the pairs of a `Cookie` header in the jar, as a browser that already holds them. */
  add(cookieHeader: string) {
    for (const pair of cookieHeader.split('; ')) this.store(pair);
  }
  private store(line: string) {
    const { name, pair, removed } = readSetCookie(line);
    if (!name) return;
    if (removed) this.cookies.delete(name);
    else this.cookies.set(name, pair);
  }
  absorb(response: Response) {
    for (const line of response.headers.getSetCookie()) this.store(line);
    return this;
  }
  header() {
    return [...this.cookies.values()].join('; ');
  }
}

/** The `Cookie` header a browser holding `cookieHeader` sends after `response`. */
export const cookiesAfter = (cookieHeader: string, response: Response) => new CookieJar([cookieHeader]).absorb(response).header();

/**
 * Opens an invitation or verification link as a browser does: the GET holds it, and its confirm page's POST redeems
 * it. `browser` keeps the cookies both answers set. Returns the last answer and where it sends the browser: the POST's
 * `redirectUrl`, or the GET's `Location` when the GET held nothing.
 */
export async function openHeldLink(kind: HeldLinkKind, token: string, browser = new CookieJar()) {
  const call = await createAppClient();
  const inBrowser = () => ({ ...defaultHeaders, Cookie: browser.header() });
  const opened = await call(invokeToken, { path: { kind, token }, headers: inBrowser() });
  browser.absorb(opened.response);
  if (cookieChange(opened.response, `${kind}-pending`) !== 'set') return { ...opened, redirectUrl: opened.response.headers.get('location') };

  const redeemed = await call(redeemLinkToken, { path: { kind }, headers: inBrowser() });
  browser.absorb(redeemed.response);
  return { ...redeemed, redirectUrl: (redeemed.data as { redirectUrl?: string } | undefined)?.redirectUrl ?? null };
}

/** Links an external identity to a user; by default a verified GitHub identity asserting the user's own address. */
export async function linkIdentity(user: { id: string; email: string }, overrides: Partial<InsertIdentityModel> = {}) {
  const [identity] = await db
    .insert(identitiesTable)
    .values({
      userId: user.id,
      provider: 'github',
      subject: 'github-user-id',
      email: user.email,
      verifiedAt: mockPastIsoDate(),
      createdAt: mockPastIsoDate(),
      ...overrides,
    })
    .returning();
  return identity;
}
