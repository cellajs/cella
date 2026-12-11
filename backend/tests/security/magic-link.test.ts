// review status:unreviewed

import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { PgAsyncDatabase, type PgTable } from 'drizzle-orm/pg-core';
import { nanoid } from 'nanoid';
import { confirmMagicLink, getHeldMagicLink, openLinkToken, sendMagicLink } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { actorsTable } from '#/modules/actors/actors-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { emailsTable } from '#/modules/user/emails-db';
import { usersTable } from '#/modules/user/user-db';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { defaultHeaders } from '../fixtures';
import {
  adminDb,
  authCookie,
  cookieChange,
  createTestOrganization,
  createTestSession,
  createTestUser,
  emailedLink,
  emailsTo,
  expectRefusal,
  insertTestSession,
  insertTestToken,
  setCookiePair,
  tokenRow,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['magic', 'passkey'] });

/** Fails the next read from `table` with the error a pool without a free connection throws. */
const failNextReadOf = (table: PgTable) => {
  const prototype = PgAsyncDatabase.prototype;
  // The `select` overloads share one runtime shape: the mock forwards `fields` as given.
  const original = prototype.select as (this: typeof prototype, fields?: unknown) => { from: (source: unknown) => unknown };
  const spy = vi.spyOn(prototype, 'select').mockImplementation(function (this: typeof prototype, fields?: unknown) {
    const builder = original.call(this, fields);
    const from = builder.from.bind(builder);
    builder.from = (source) => {
      if (source !== table) return from(source);
      spy.mockRestore();
      throw new Error('timeout exceeded when trying to connect');
    };
    return builder as never;
  });
  onTestFinished(() => spy.mockRestore());
};

/** A magic link row for `user`, optionally already opened with a single-use token (hash at rest). */
const magicLink = (user: { id: string; email: string }, opened?: { singleUse: string }) =>
  insertTestToken('magic', user, { expiresInMs: 5 * 60 * 1000, openedWith: opened?.singleUse });

/** An opened magic link stays usable only in the browser that holds its own single-use cookie. */
describe('magic link replay', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  it("must not replay an opened magic link via another link's single-use cookie", async () => {
    const victim = await createTestUser(`magic-victim-${nanoid(6)}@security-test.com`.toLowerCase());
    const { raw } = await magicLink(victim, { singleUse: nanoid(40) });

    // The attacker's own opened link hands them a validly signed `magic` cookie with another value.
    const { error, response } = await call(openLinkToken, {
      path: { kind: 'magic', token: raw },
      headers: { ...defaultHeaders, Cookie: authCookie('magic', nanoid(40)) },
    });
    await expectRefusal({ response, error }, 401, 'magic_opened');
    expect(cookieChange(response, 'session')).toBeUndefined();
  });

  it('tells a second click from the email client that the link was opened, not that it expired', async () => {
    const user = await createTestUser(`double-click-${nanoid(6)}@security-test.com`.toLowerCase());
    const { raw, row } = await magicLink(user);
    // A click in an email client is a navigation from another site: only the Lax request marker comes along.
    const click = () =>
      call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: { ...defaultHeaders, Cookie: authCookie('magic-requested', row.id) } });

    const first = await click();
    expect(first.response.status).toBe(302);
    expect(cookieChange(first.response, 'session')).toBe('set');

    const second = await click();
    await expectRefusal(second, 401, 'magic_opened');
    expect(second.error).toMatchObject({ severity: 'info' });
    expect(cookieChange(second.response, 'session')).toBeUndefined();

    // Of two clicks at once, exactly one signs in and the other is refused with `magic_opened`.
    const next = await magicLink(user);
    const overlapping = await Promise.all(
      [0, 1].map(() =>
        call(openLinkToken, {
          path: { kind: 'magic', token: next.raw },
          headers: { ...defaultHeaders, Cookie: authCookie('magic-requested', next.row.id) },
        }),
      ),
    );
    expect(overlapping.map(({ response }) => response.status).sort()).toEqual([302, 401]);
    expect(overlapping.find(({ response }) => response.status === 401)?.error).toMatchObject({ type: 'magic_opened' });
  });

  it('still refuses an opened link past its window as expired', async () => {
    const user = await createTestUser(`window-${nanoid(6)}@security-test.com`.toLowerCase());
    const { raw, row } = await magicLink(user, { singleUse: nanoid(40) });
    await db
      .update(tokensTable)
      .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(tokensTable.id, row.id));

    const { error, response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: defaultHeaders });
    await expectRefusal({ response, error }, 401, 'magic_expired');
    expect(cookieChange(response, 'session')).toBeUndefined();
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('lets the browser that opened the link open it again (positive control)', async () => {
    const user = await createTestUser(`magic-owner-${nanoid(6)}@security-test.com`.toLowerCase());
    const singleUse = nanoid(40);
    const { raw, row } = await magicLink(user, { singleUse });

    const { response } = await call(openLinkToken, {
      path: { kind: 'magic', token: raw },
      headers: { ...defaultHeaders, Cookie: authCookie('magic', singleUse) },
    });
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');
    expect(response.headers.get('location')?.startsWith(appConfig.frontendUrl)).toBe(true);
    expect((await tokenRow(row.id)).redeemedAt).not.toBeNull();
  });
});

/**
 * Opening a magic link signs in directly only in the browser that asked for it. Anywhere else the link waits for a
 * confirmation on the app's page: a link planted in someone's browser (login CSRF) or fetched by an email scanner signs
 * nobody in and is not used up, while the owner can still finish on another device with one click.
 */
describe('magic link opened in another browser', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  const newUser = () => createTestUser(`magic-${nanoid(6)}@security-test.com`.toLowerCase());
  const openedAt = async (id: string) => (await tokenRow(id))?.redeemedAt ?? null;
  const confirmPage = new URL('/auth/confirm-sign-in', appConfig.frontendUrl).toString();

  it('must not sign in via a magic link opened in a browser that did not ask for it', async () => {
    const user = await newUser();
    const { raw, row } = await magicLink(user);

    const { response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: defaultHeaders });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(confirmPage);
    // The link's URL holds the secret: no page after the redirect may send the URL as a Referer.
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(cookieChange(response, 'session')).toBeUndefined();
    expect(cookieChange(response, 'magic-held')).toBe('set');
    expect(await openedAt(row.id)).toBeNull();

    // A `magic-requested` marker for a different link does not count as asking for this link.
    const own = await magicLink(await newUser());
    const planted = await call(openLinkToken, {
      path: { kind: 'magic', token: raw },
      headers: { ...defaultHeaders, Cookie: authCookie('magic-requested', own.row.id) },
    });
    expect(planted.response.headers.get('location')).toBe(confirmPage);
    expect(cookieChange(planted.response, 'session')).toBeUndefined();
    expect(await openedAt(row.id)).toBeNull();
  });

  it("must not skip the confirmation via another link's single-use cookie", async () => {
    const attacker = await newUser();
    const { raw, row } = await magicLink(attacker);

    // The victim's browser holds a validly signed `magic` cookie from opening its own link minutes ago.
    const { response } = await call(openLinkToken, {
      path: { kind: 'magic', token: raw },
      headers: { ...defaultHeaders, Cookie: authCookie('magic', nanoid(40)) },
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(confirmPage);
    expect(cookieChange(response, 'session')).toBeUndefined();
    expect(await openedAt(row.id)).toBeNull();
  });

  it('must not let a link scanner use up the link', async () => {
    const user = await newUser();
    const { raw, row } = await magicLink(user);

    for (let fetchByScanner = 0; fetchByScanner < 2; fetchByScanner++) {
      const { response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: defaultHeaders });
      expect(response.headers.get('location')).toBe(confirmPage);
    }
    expect(await openedAt(row.id)).toBeNull();

    const { response } = await call(openLinkToken, {
      path: { kind: 'magic', token: raw },
      headers: { ...defaultHeaders, Cookie: authCookie('magic-requested', row.id) },
    });
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');
  });

  it('must not confirm a link this browser does not hold', async () => {
    const { error, response } = await call(confirmMagicLink, { headers: defaultHeaders });
    await expectRefusal({ response, error }, 401, 'magic_expired');
    expect(cookieChange(response, 'session')).toBeUndefined();
  });

  it("must not confirm a planted link into its sender's account while signed in", async () => {
    const victim = await newUser();
    const attacker = await newUser();
    const { raw, row } = await magicLink(attacker);

    const cookies = [await createTestSession(victim), authCookie('magic-held', raw)].join('; ');
    const { error, response } = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: cookies } });
    await expectRefusal({ response, error }, 409, 'user_mismatch');
    expect(await openedAt(row.id)).toBeNull();
  });

  it('shows the address and signs in after the confirmation (positive control)', async () => {
    const user = await newUser();
    const { raw, row } = await magicLink(user);

    const opened = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: defaultHeaders });
    const held = setCookiePair(opened.response, 'magic-held');
    expect(held).toBeDefined();

    const pending = await call(getHeldMagicLink, { headers: { ...defaultHeaders, Cookie: held! } });
    expect(pending.response.status).toBe(200);
    expect((pending.data as { email: string }).email).toBe(user.email);

    const confirmed = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: held! } });
    expect(confirmed.response.status).toBe(303);
    expect(cookieChange(confirmed.response, 'session')).toBe('set');
    expect(await openedAt(row.id)).not.toBeNull();
  });

  it('marks the requesting browser alike whether or not the address has an account', async () => {
    setTestConfig({ selfRegistration: false });
    const known = await newUser();

    for (const email of [known.email, `unknown-${nanoid(6)}@security-test.com`.toLowerCase()]) {
      const { response } = await call(sendMagicLink, { body: { email }, headers: defaultHeaders });
      expect(response.status).toBe(204);
      expect(cookieChange(response, 'magic-requested')).toBe('set');
    }
    setTestConfig({ selfRegistration: true });
  });
});

/** Token hashes are keyed by `DATA_HASH_SECRET`: a row holding a plain SHA-256 of a chosen value signs nobody in. */
describe('magic link planted in the database', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  it('must not sign in via a magic link row stored with the plain SHA-256 of a chosen value', async () => {
    const victim = await createTestUser(`planted-${nanoid(6)}@security-test.com`.toLowerCase());
    const chosen = nanoid(40);
    const [row] = await adminDb
      .insert(tokensTable)
      .values({
        kind: 'magic',
        secretHash: createHash('sha256').update(chosen, 'utf8').digest('hex'),
        email: victim.email,
        userId: victim.id,
        createdBy: victim.id,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      })
      .returning();

    const opened = await call(openLinkToken, { path: { kind: 'magic', token: chosen }, headers: defaultHeaders });
    await expectRefusal(opened, 401, 'magic_not_found');
    expect(cookieChange(opened.response, 'session')).toBeUndefined();

    const confirmed = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: authCookie('magic-held', chosen) } });
    await expectRefusal(confirmed, 401, 'magic_not_found');
    expect(cookieChange(confirmed.response, 'session')).toBeUndefined();
    expect((await tokenRow(row.id))?.redeemedAt).toBeNull();
  });
});

/** A link request creates nothing: a new address gets its account at the click, which proves the inbox. */
describe('magic-link sign-up', async () => {
  const call = await createAppClient();

  beforeAll(() => {
    setTestConfig({ selfRegistration: true });
  });
  afterEach(async () => await clearSecurityTestData());

  const newcomer = () => `newcomer-${nanoid(6)}@security-test.com`.toLowerCase();

  const closeRegistration = () => {
    setTestConfig({ selfRegistration: false });
    onTestFinished(() => setTestConfig({ selfRegistration: true }));
  };

  const requestLink = async (email: string) => {
    const emailed = emailsTo(email).length;
    const { response } = await call(sendMagicLink, { body: { email }, headers: defaultHeaders });
    expect(response.status).toBe(204);
    // The link goes out after the answer.
    await vi.waitFor(() => expect(emailsTo(email)).toHaveLength(emailed + 1));
    const { url, token: rawToken } = emailedLink('magicLinkUrl');
    expect(url).toBe(`${appConfig.apiAuthUrl}/invoke-token/magic/${rawToken}`);
    return { rawToken, requestedHere: setCookiePair(response, 'magic-requested') };
  };

  const openLink = (rawToken: string, cookie: string) =>
    call(openLinkToken, { path: { kind: 'magic', token: rawToken }, headers: { ...defaultHeaders, Cookie: cookie } });

  const rowsFor = async (email: string) => ({
    users: await db.select().from(usersTable).where(eq(usersTable.email, email)),
    emails: await db.select().from(emailsTable).where(eq(emailsTable.email, email)),
  });
  const tokensFor = (email: string) => db.select().from(tokensTable).where(eq(tokensTable.email, email));
  const actorCount = async () => (await db.select({ id: actorsTable.id }).from(actorsTable)).length;

  it("must not create an account via requesting a magic link for someone else's address", async () => {
    const email = newcomer();
    const actorsBefore = await actorCount();

    await requestLink(email);

    expect(await rowsFor(email)).toEqual({ users: [], emails: [] });
    expect(await actorCount()).toBe(actorsBefore);
    expect(await tokensFor(email)).toEqual([expect.objectContaining({ kind: 'magic', userId: null, createdBy: null, redeemedAt: null })]);
  });

  it('creates the account with its address verified when the link is clicked, and signs in (positive control)', async () => {
    const email = newcomer();
    const { rawToken, requestedHere } = await requestLink(email);

    const { response } = await openLink(rawToken, requestedHere);
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');

    const { users, emails } = await rowsFor(email);
    expect(users).toHaveLength(1);
    expect(emails).toEqual([expect.objectContaining({ userId: users[0].id, provenAt: expect.any(String), lastProvenVia: 'magic' })]);
    expect(await tokensFor(email)).toEqual([expect.objectContaining({ userId: users[0].id })]);
  });

  it('lets an invited address sign up while registration is closed, claiming its invitation at the click', async () => {
    closeRegistration();
    const organization = await createTestOrganization();
    const inviter = await createTestUser(`inviter-${nanoid(6)}@security-test.com`.toLowerCase());
    const email = newcomer();
    const { inactiveMembership } = await createInvitation({ organization, email, createdBy: inviter.id });

    const { rawToken, requestedHere } = await requestLink(email);
    expect((await rowsFor(email)).users).toHaveLength(0);

    const { response } = await openLink(rawToken, requestedHere);
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');

    const { users } = await rowsFor(email);
    expect(users).toHaveLength(1);
    const [claimed] = await db.select().from(invitationsTable).where(eq(invitationsTable.id, inactiveMembership.id));
    expect(claimed.userId).toBe(users[0].id);
  });

  it.each([
    { invitation: 'deleted', end: (id: string) => db.delete(invitationsTable).where(eq(invitationsTable.id, id)) },
    {
      // A decline deletes the invitation's links; a link that a direct write leaves behind still permits nothing.
      invitation: 'declined',
      end: (id: string) => db.update(invitationsTable).set({ status: 'declined', declinedAt: getIsoDate() }).where(eq(invitationsTable.id, id)),
    },
  ])('must not sign up while registration is closed via the leftover link of a $invitation invitation', async ({ end }) => {
    const organization = await createTestOrganization();
    const inviter = await createTestUser(`inviter-${nanoid(6)}@security-test.com`.toLowerCase());
    const email = newcomer();
    const { inactiveMembership } = await createInvitation({ organization, email, createdBy: inviter.id });
    const { rawToken, requestedHere } = await requestLink(email);

    await end(inactiveMembership.id);
    closeRegistration();

    const { error, response } = await openLink(rawToken, requestedHere);
    await expectRefusal({ response, error }, 403, 'sign_up_restricted');
    expect((await rowsFor(email)).users).toHaveLength(0);
  });

  it('signs in to an account that took the address since the link went out, creating no second one', async () => {
    const email = newcomer();
    const { rawToken, requestedHere } = await requestLink(email);
    const holder = await createTestUser(email);

    const { response } = await openLink(rawToken, requestedHere);
    expect(response.status).toBe(302);
    expect(cookieChange(response, 'session')).toBe('set');

    const { users, emails } = await rowsFor(email);
    expect(users.map((user) => user.id)).toEqual([holder.id]);
    expect(emails).toEqual([expect.objectContaining({ provenAt: expect.any(String), lastProvenVia: 'magic' })]);
  });

  it('must not create an account via a sign-up link once registration has closed', async () => {
    const email = newcomer();
    const { rawToken, requestedHere } = await requestLink(email);
    closeRegistration();

    const { error, response } = await openLink(rawToken, requestedHere);
    await expectRefusal({ response, error }, 403, 'sign_up_restricted');
    expect(cookieChange(response, 'session')).toBeUndefined();
    expect((await rowsFor(email)).users).toHaveLength(0);
    expect(await tokensFor(email)).toEqual([expect.objectContaining({ redeemedAt: null, userId: null })]);
  });

  it('must not confirm a planted sign-up link into a new account while signed in', async () => {
    const victim = await createTestUser(`victim-${nanoid(6)}@security-test.com`.toLowerCase());
    const email = newcomer();
    const { rawToken } = await requestLink(email);

    const cookies = [await createTestSession(victim), authCookie('magic-held', rawToken)].join('; ');
    const { error, response } = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: cookies } });
    await expectRefusal({ response, error }, 409, 'user_mismatch');
    expect((await rowsFor(email)).users).toHaveLength(0);
    expect(await tokensFor(email)).toEqual([expect.objectContaining({ redeemedAt: null, userId: null })]);
  });

  it('shows the address of a sign-up link opened elsewhere, and creates the account on confirmation', async () => {
    const email = newcomer();
    const { rawToken } = await requestLink(email);

    const opened = await call(openLinkToken, { path: { kind: 'magic', token: rawToken }, headers: defaultHeaders });
    const held = setCookiePair(opened.response, 'magic-held');
    expect((await rowsFor(email)).users).toHaveLength(0);

    const pending = await call(getHeldMagicLink, { headers: { ...defaultHeaders, Cookie: held } });
    expect((pending.data as { email: string }).email).toBe(email);

    const confirmed = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: held } });
    expect(confirmed.response.status).toBe(303);
    expect(cookieChange(confirmed.response, 'session')).toBe('set');
    expect((await rowsFor(email)).users).toHaveLength(1);
  });

  it('keeps one live sign-up link per address', async () => {
    const email = newcomer();
    const first = await requestLink(email);
    const second = await requestLink(email);

    const tokens = await tokensFor(email);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].secretHash).toBe(hashToken(second.rawToken));

    const { error, response } = await openLink(first.rawToken, first.requestedHere);
    await expectRefusal({ response, error }, 401, 'magic_not_found');
  });
});

/** A stale session cookie counts as no session, but a failed session read fails the request and signs nobody in. */
describe('magic link in a browser with a stale session cookie', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  const staleCookies = async (owner: { id: string }) => {
    const revoked = await insertTestSession(owner);
    await db.update(sessionsTable).set({ revokedAt: new Date().toISOString(), revocationReason: 'sign_out' }).where(eq(sessionsTable.id, revoked.id));
    const expired = await insertTestSession(owner, { expiresInMs: -1000 });
    return { revoked: revoked.cookie, expired: expired.cookie, unknown: authCookie('session', nanoid(40)) };
  };

  it('must not lock the owner out of their magic link via a stale session cookie in the browser', async () => {
    const owner = await createTestUser(`stale-${nanoid(6)}@security-test.com`.toLowerCase());

    for (const [kind, stale] of Object.entries(await staleCookies(owner))) {
      const { raw, row } = await magicLink(owner);
      const cookies = [stale, authCookie('magic-requested', row.id)].join('; ');

      const { response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: { ...defaultHeaders, Cookie: cookies } });
      expect(response.status, kind).toBe(302);
      expect(response.headers.get('location'), kind).not.toContain('/auth/error');
      expect(cookieChange(response, 'session'), kind).toBe('set');
    }
  });

  it('still refuses a link while a live session of another account is in the browser (positive control)', async () => {
    const owner = await createTestUser(`owner-${nanoid(6)}@security-test.com`.toLowerCase());
    const other = await createTestUser(`other-${nanoid(6)}@security-test.com`.toLowerCase());
    const { raw, row } = await magicLink(owner);
    const cookies = [await createTestSession(other), authCookie('magic-requested', row.id)].join('; ');

    const { error, response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: { ...defaultHeaders, Cookie: cookies } });
    await expectRefusal({ response, error }, 409, 'user_mismatch');
    expect(cookieChange(response, 'session')).toBeUndefined();
  });

  it('must not open a magic link as signed out via a session read that failed', async () => {
    const owner = await createTestUser(`owner-${nanoid(6)}@security-test.com`.toLowerCase());
    const other = await createTestUser(`other-${nanoid(6)}@security-test.com`.toLowerCase());
    const { raw, row } = await magicLink(owner);
    const cookies = [await createTestSession(other), authCookie('magic-requested', row.id)].join('; ');

    // The session read fails: with the signed-in account unknown, nobody signs in.
    failNextReadOf(sessionsTable);
    const { response } = await call(openLinkToken, { path: { kind: 'magic', token: raw }, headers: { ...defaultHeaders, Cookie: cookies } });
    expect(response.status).toBe(503);
    expect(cookieChange(response, 'session')).toBeUndefined();
    expect((await tokenRow(row.id)).redeemedAt).toBeNull();
  });
});
