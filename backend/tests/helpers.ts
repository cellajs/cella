// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { and, eq, like } from 'drizzle-orm';
import { openLinkToken, redeemLinkToken } from 'sdk';
import { appConfig, type EntityRole, type TenantKind, type TokenKind } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { expect, onTestFinished, vi } from 'vitest';
import { baseDb as db, getMaintenanceDb } from '#/db/db';
import { env } from '#/env';
import { mailer } from '#/lib/mailer';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { mockPastIsoDate } from '#/mocks';
import { type AuthMethod, isSecondFactor, type StepUpProof } from '#/modules/auth/core/auth-methods';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { authCookieName, type CookieName, sealAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { type SessionKind, sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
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

/** The maintenance connection, past RLS: on it tests see rows that a `runtime_role` connection would hide. */
export const maintenanceDb = getMaintenanceDb('test setup');

type Answer = Response | { response: Response; error?: unknown } | { status: number; body?: unknown };

/**
 * Asserts the app refused with exactly this status and error type; a raw response's body is read from a clone.
 * A raw response is told by its shape: a `fetch` response is no instance of the node server's global `Response`.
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

/** Every email the app handed the mailer in this test, one per recipient, in the order sent. */
export const sentEmails = () =>
  vi.mocked(mailer.sendEmails).mock.calls.flatMap(([template, statics, recipients]) =>
    recipients.map((recipient) => ({
      template,
      statics: statics as Record<string, unknown>,
      recipient: recipient as typeof recipient & Record<string, unknown>,
    })),
  );

export const emailsTo = (email: string) => sentEmails().filter(({ recipient }) => recipient.email === email);

/** Waits for email sent after the response: a loaded runner can take longer than `vi.waitFor`'s default second. */
export const waitForEmail = (assert: () => void) => vi.waitFor(assert, { timeout: 10_000 });

/** Sends this test's email through the real Brevo path and fails its next request like an unreachable Brevo. */
export const failNextEmailSend = () => {
  onTestFinished(overrideConfig(env, { BREVO_API_KEY: 'test-brevo-key' }));
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError('fetch failed'));
};

/** Ends the window of every bucket under `keyPrefix`; email caps keep their buckets across tests and runs. */
export const endRateLimitWindows = (keyPrefix: string) => maintenanceDb.delete(rateLimitsTable).where(like(rateLimitsTable.key, `${keyPrefix}:%`));

/** The link at `key` in the last email (or the last email to `email`) and the raw token at its end. */
export function emailedLink(key: string, email?: string) {
  const last = (email ? emailsTo(email) : sentEmails()).at(-1);
  const url = last?.statics[key] ?? last?.recipient[key];
  if (typeof url !== 'string') throw new Error(`The last email carries no ${key}`);
  const token = url.split('/').at(-1) ?? '';
  expect(token, url).not.toBe('');
  return { url, token };
}

/** An error response without the members that differ per request. */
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

/** Sends a request past the SDK and reads raw JSON: SDK parsing would hide a field the schema does not declare. */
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

/** Inserts an active MFA challenge for `user` like a sign-in with `authMethod`; returns the raw token. */
export async function createMfaToken(user: { id: string; email: string }, authMethod: AuthMethod = 'magic') {
  return (await insertTestToken('mfa-challenge', user, { expiresInMs: 10 * 60 * 1000, authMethod })).raw;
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
 * A user with the `admin` system role and a passkey: the role counts only for an account with a second factor.
 * A `createTestSession` session then counts as a passkey sign-in within the step-up window every write asks for.
 */
export async function createSystemAdminUser(email: string) {
  const user = await createTestUser(email);

  await grantSystemAdmin(user);
  await insertPasskey(user);

  return user;
}

/** Gives `user` the `admin` system role. `runtime_role` may only read `system_roles`: a trigger refuses its writes. */
export const grantSystemAdmin = (user: { id: string }) =>
  maintenanceDb.insert(systemRolesTable).values({ id: user.id, userId: user.id, role: 'admin', createdAt: mockPastIsoDate() });

/** Registers a software passkey to `user`; returns its row id and the authenticator that answers its challenges. */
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

/** Makes `userId` a member of `organization`; `columns` give the role and menu order. */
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

/** Creates a tenant, then an organization in it; a demo tenant expires a day later. */
export async function createTestOrganization(
  overrides?: Partial<ReturnType<typeof mockOrganization>>,
  tenantKind: TenantKind = 'live',
): Promise<OrganizationModel> {
  const expiresAt = tenantKind === 'demo' ? new Date(Date.now() + 86_400_000).toISOString() : null;
  const [tenant] = await db.insert(tenantsTable).values({ kind: tenantKind, expiresAt }).returning();

  const orgData = mockOrganization();
  const [organization] = await db
    .insert(organizationsTable)
    .values({ ...orgData, ...overrides, tenantId: tenant.id })
    .returning();

  return organization;
}

export interface TestSessionOpts {
  /** Defaults as a sign-in records it: `mfa` when `steppedUpVia` is a second factor. */
  kind?: SessionKind;
  authMethod?: AuthMethod;
  /** Backdates the session's creation, e.g. past the step-up window. */
  ageMs?: number;
  expiresInMs?: number;
  /** Marks the session stepped up by this proof from its creation, and adds the step-up cookie; a passkey sign-in records `passkey`. */
  steppedUpVia?: StepUpProof;
  /** The SSO connection a federation sign-in came through. */
  connectionId?: string;
  /** The browser signed in from, recorded as a device; left out, the session names none, as an embedded one. */
  deviceIdHash?: string;
}

/** Inserts a session row like a sign-in does: the cookie carries the token, the row keeps its hash. */
export async function insertTestSession(
  user: { id: string },
  {
    authMethod = 'passkey',
    steppedUpVia = authMethod === 'passkey' ? 'passkey' : undefined,
    kind = isSecondFactor(steppedUpVia) ? 'mfa' : 'regular',
    ageMs = 0,
    expiresInMs = 7 * 24 * 60 * 60 * 1000,
    connectionId,
    deviceIdHash,
  }: TestSessionOpts = {},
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
    authMethod,
    createdAt,
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
    connectionId,
    deviceIdHash,
    steppedUpAt: steppedUpVia ? createdAt : null,
    steppedUpVia: steppedUpVia ?? null,
    steppedUpSecretHash: stepUp?.hash ?? null,
  });

  if (deviceIdHash) await db.insert(devicesTable).values({ userId: user.id, deviceIdHash, createdAt, lastSignInAt: createdAt }).onConflictDoNothing();

  // A session stepped up at sign-in also gets the step-up cookie that its `steppedUpSecretHash` matches.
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
  /** From now; negative for a token that already expired. Defaults to a magic link's lifetime. */
  expiresInMs?: number;
  /** Marks the row opened in a browser that holds this single-use value, like opening the link does. */
  openedWith?: string;
}

/** Inserts a token row like issuing does: the raw value goes in the link or cookie, the row keeps its hash. */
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

/** The row of `kind` a raw token names, found by its hash; undefined once the token is spent. */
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

/** The last Set-Cookie line for the auth cookie `name`: a browser keeps the last one. */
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

/** One browser's cookies, path-blind since the server ignores extras; a cookie a response removes leaves the jar. */
export class CookieJar {
  private readonly cookies = new Map<string, string>();
  /** Each initial entry is a `Cookie` header: one pair, or several joined by `; `. */
  constructor(initial: string[] = []) {
    for (const header of initial) this.add(header);
  }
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

/** Opens a held link like a browser: the GET holds it and the confirm page's POST redeems it. */
export async function openHeldLink(kind: HeldLinkKind, token: string, browser = new CookieJar()) {
  const call = await createAppClient();
  const inBrowser = () => ({ ...defaultHeaders, Cookie: browser.header() });
  const opened = await call(openLinkToken, { path: { kind, token }, headers: inBrowser() });
  browser.absorb(opened.response);
  if (cookieChange(opened.response, `${kind}-held`) !== 'set') return { ...opened, redirectUrl: opened.response.headers.get('location') };

  const redeemed = await call(redeemLinkToken, { path: { kind }, headers: inBrowser() });
  browser.absorb(redeemed.response);
  return { ...redeemed, redirectUrl: (redeemed.data as { redirectUrl?: string } | undefined)?.redirectUrl ?? null };
}

/** Links an external identity to a user; by default a proven institution identity asserting the user's own address. */
export async function linkIdentity(user: { id: string; email: string }, overrides: Partial<InsertIdentityModel> = {}) {
  const [identity] = await db
    .insert(identitiesTable)
    .values({
      userId: user.id,
      kind: 'sso',
      provider: 'surfconext',
      subject: 'institution-user-id',
      email: user.email,
      provenAt: mockPastIsoDate(),
      createdAt: mockPastIsoDate(),
      ...overrides,
    })
    .returning();
  return identity;
}
