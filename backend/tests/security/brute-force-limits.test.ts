// review:unreviewed

import { eq, like } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  batchCreateOrganizations,
  checkEmail,
  checkOrganizationSlug,
  confirmMagicLink,
  getLtiKeySet,
  openLinkToken,
  sendMagicLink,
  signInWithTotp,
  signOut,
  stepUp,
  updateOrganization,
} from 'sdk';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { getMaintenanceDb } from '#/db/db';
import { keyPartOf } from '#/middlewares/rate-limiter/buckets';
import { ltiKeySetLimiter } from '#/middlewares/rate-limiter/limiters';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { magicLinkEmail } from '../../emails';
import { defaultHeaders, overrideConfig } from '../fixtures';
import {
  authCookie,
  CookieJar,
  cookieChange,
  createMfaToken,
  createTestOrganization,
  createTestUser,
  createTotpUser,
  emailedLink,
  emailsTo,
  expectRejection,
  membersOf,
  sessionRow,
  setCookiePair,
  totpCode,
  waitForEmail,
  wrongTotpCode,
} from '../helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData, createTestTenant } from './helpers';
import { insertSession } from './session-helpers';

vi.unmock('#/middlewares/rate-limiter/core');
/** A fresh client IP per test: limiter rows outlive a run, and the IP-keyed budgets must start empty. */
const randomIp = () => `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
const fromIp = (ip: string) => ({ ...defaultHeaders, 'x-forwarded-for': ip });

const lockoutEmailsTo = (email: string) => emailsTo(email).filter(({ statics }) => statics.type === 'totp-lockout');
const magicLinkEmailsTo = (email: string) => emailsTo(email).filter(({ template }) => template === magicLinkEmail);

/**
 * After the configured number of failures the next attempt is rejected with 429, even one that would succeed.
 * Every other backend test mocks the limiters: this file is where they are proven.
 */
describe('brute-force budgets', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  it('must not keep emailing an address magic links via /auth/send-magic-link from ever new client addresses', async () => {
    const owner = await createTestUser(`magic-limit-${nanoid(8)}@security-test.com`.toLowerCase());
    const other = await createTestUser(`magic-other-${nanoid(8)}@security-test.com`.toLowerCase());
    /** Each request comes from a new client address: the budget is the mailbox's. */
    const request = (email: string) => call(sendMagicLink, { body: { email }, headers: fromIp(randomIp()) });

    for (let attempt = 0; attempt < 3; attempt++) expect((await request(owner.email)).response.status).toBe(204);

    const blocked = await request(owner.email);
    expect(blocked.response.status).toBe(429);
    // The sign-in page points at the links already sent by this type.
    expect(blocked.error?.type).toBe('magic_link_recently_sent');
    // Each link goes out after its response.
    await waitForEmail(() => expect(magicLinkEmailsTo(owner.email)).toHaveLength(3));

    // Another address is unaffected (positive control).
    expect((await request(other.email)).response.status).toBe(204);
    await waitForEmail(() => expect(magicLinkEmailsTo(other.email)).toHaveLength(1));
  });

  it('must not tell an address with an account from one without via the magic link budget, once the owner opens a link', async () => {
    const account = (await createTestUser(`magic-account-${nanoid(8)}@security-test.com`.toLowerCase())).email;
    const nobody = `magic-nobody-${nanoid(8)}@security-test.com`.toLowerCase();
    const request = async (email: string) => (await call(sendMagicLink, { body: { email }, headers: fromIp(randomIp()) })).response.status;

    for (let attempt = 0; attempt < 3; attempt++) {
      await request(account);
      // Each link goes out after its response and deletes the address's previous link: the newest is the last emailed.
      await waitForEmail(() => expect(magicLinkEmailsTo(account)).toHaveLength(attempt + 1));
      await request(nobody);
    }

    // Following the rejection's text, the account holder opens and confirms the newest link in another browser.
    const opened = await call(openLinkToken, { path: { kind: 'magic', token: emailedLink('magicLinkUrl', account).token }, headers: defaultHeaders });
    const held = setCookiePair(opened.response, 'magic-held') ?? '';
    const confirmed = await call(confirmMagicLink, { headers: { ...defaultHeaders, Cookie: held } });
    expect(cookieChange(confirmed.response, 'session')).toBe('set');

    expect([await request(account), await request(nobody)]).toEqual([429, 429]);
  });

  it('lets a browser that signed in to the account before keep signing in by link, signed out in between', async () => {
    const owner = await createTestUser(`magic-again-${nanoid(8)}@security-test.com`.toLowerCase());
    const browser = new CookieJar();
    const ip = fromIp(randomIp());
    const inBrowser = () => ({ ...ip, Cookie: browser.header() });

    for (let signIn = 0; signIn < 4; signIn++) {
      const sent = await call(sendMagicLink, { body: { email: owner.email }, headers: inBrowser() });
      expect(sent.response.status).toBe(204);
      browser.absorb(sent.response);
      await waitForEmail(() => expect(magicLinkEmailsTo(owner.email)).toHaveLength(signIn + 1));

      const opened = await call(openLinkToken, { path: { kind: 'magic', token: emailedLink('magicLinkUrl').token }, headers: inBrowser() });
      expect(cookieChange(opened.response, 'session')).toBe('set');
      browser.absorb(opened.response);

      browser.absorb((await call(signOut, { headers: inBrowser() })).response);
    }
  });

  it('must cap magic links to one address from a recognized browser', async () => {
    const owner = await createTestUser(`magic-copied-${nanoid(8)}@security-test.com`.toLowerCase());
    const browser = new CookieJar();
    const inBrowser = () => ({ ...fromIp(randomIp()), Cookie: browser.header() });
    browser.absorb((await call(sendMagicLink, { body: { email: owner.email }, headers: inBrowser() })).response);
    await waitForEmail(() => expect(magicLinkEmailsTo(owner.email)).toHaveLength(1));
    const opened = await call(openLinkToken, { path: { kind: 'magic', token: emailedLink('magicLinkUrl').token }, headers: inBrowser() });
    expect(cookieChange(opened.response, 'session')).toBe('set');

    // A copy of the device cookie the sign-in left, sent from ever new client addresses.
    const copied = setCookiePair(opened.response, 'device-id');
    const request = () => call(sendMagicLink, { body: { email: owner.email }, headers: { ...fromIp(randomIp()), Cookie: copied } });

    // More than the three an unrecognized browser gets (positive control), up to the recognized browser's own budget.
    for (let attempt = 0; attempt < 10; attempt++) expect((await request()).response.status).toBe(204);
    await expectRejection(await request(), 429, 'magic_link_recently_sent');
    expect(magicLinkEmailsTo(owner.email)).toHaveLength(11);
  });

  it('must not keep guessing authenticator codes via /auth/step-up', async () => {
    const user = await createTotpUser(`step-up-limit-${nanoid(8)}@security-test.com`);
    const session = await insertSession(user);
    const headers = { ...session.headers, 'x-forwarded-for': randomIp() };

    for (let attempt = 0; attempt < 5; attempt++) {
      const { response } = await call(stepUp, { body: { totpCode: wrongTotpCode() }, headers });
      expect(response.status).toBe(401);
    }

    // Blocked now, even with the right code.
    const { response } = await call(stepUp, { body: { totpCode: totpCode() }, headers });
    expect(response.status).toBe(429);
    expect((await sessionRow(session.id)).steppedUpAt).toBeNull();
  });

  it('lets the owner through with the right code before the budget runs out (positive control)', async () => {
    const user = await createTotpUser(`step-up-limit-ok-${nanoid(8)}@security-test.com`);
    const session = await insertSession(user);
    const headers = { ...session.headers, 'x-forwarded-for': randomIp() };

    expect((await call(stepUp, { body: { totpCode: wrongTotpCode() }, headers })).response.status).toBe(401);
    const { response } = await call(stepUp, { body: { totpCode: totpCode() }, headers });
    expect(response.status).toBe(204);
  });

  it('must not keep guessing step-up codes from one address by moving from account to account', async () => {
    const ip = randomIp();
    const holder = async () => {
      const user = await createTotpUser(`step-up-address-${nanoid(8)}@security-test.com`);
      return (await insertSession(user)).headers;
    };
    const guess = (headers: Record<string, string>, code: string, from = ip) =>
      call(stepUp, { body: { totpCode: code }, headers: { ...headers, 'x-forwarded-for': from } });

    // Two accounts, each up to the budget of its own.
    for (const headers of [await holder(), await holder()]) {
      for (let attempt = 0; attempt < 5; attempt++) expect((await guess(headers, wrongTotpCode())).response.status).toBe(401);
    }

    const third = await holder();
    expect((await guess(third, totpCode())).response.status).toBe(429);
    // The address is what is blocked: the same account passes from another one (positive control).
    expect((await guess(third, totpCode(), randomIp())).response.status).toBe(204);
  });

  it('must not keep looking up addresses via check-email', async () => {
    const ip = randomIp();
    const known = await createTestUser(`known-${nanoid(6)}@security-test.com`.toLowerCase());

    // Every lookup counts, a hit as much as a miss.
    for (let attempt = 0; attempt < 30; attempt++) {
      const email = attempt % 2 ? known.email : `nobody-${nanoid(6)}@security-test.com`.toLowerCase();
      const { response } = await call(checkEmail, { body: { email }, headers: fromIp(ip) });
      expect(response.status).toBe(200);
    }
    const blocked = await call(checkEmail, { body: { email: known.email }, headers: fromIp(ip) });
    expect(blocked.response.status).toBe(429);
    // The rejection states the wait alone, and the table counts the client under a pseudonym, never its address.
    expect(membersOf(blocked.error)).toEqual({ retryAfter: expect.any(Number) });
    const keys = getMaintenanceDb('rate limit test').select({ key: rateLimitsTable.key }).from(rateLimitsTable);
    expect(await keys.where(like(rateLimitsTable.key, `%${ip}%`))).toEqual([]);
    expect(
      await getMaintenanceDb('rate limit test')
        .select({ key: rateLimitsTable.key })
        .from(rateLimitsTable)
        .where(eq(rateLimitsTable.key, `emailEnum_limit:${keyPartOf('ip', ip)}`)),
    ).toHaveLength(1);

    // Another client is unaffected (positive control).
    const other = await call(checkEmail, { body: { email: known.email }, headers: fromIp(randomIp()) });
    expect(other.response.status).toBe(200);
  });

  it('must not keep looking up organization slugs of other tenants via the check, a create or a rename', async () => {
    const acme = await createTestOrganization();
    const prober = await createTestTenant(`slug-budget-${nanoid(6)}`.toLowerCase());
    const headers = { ...defaultHeaders, Cookie: prober.sessionCookie };
    const path = { organizationId: prober.organization.id };
    const check = () => call(checkOrganizationSlug, { body: { slug: acme.slug }, headers });

    // Every lookup counts, whatever its response.
    for (let attempt = 0; attempt < 200; attempt++) expect((await check()).response.status).toBe(200);
    await expectRejection(await check(), 429, 'too_many_requests');
    // A create and a rename tell the same with their 409: they spend the same budget.
    const create = await call(batchCreateOrganizations, { body: [{ id: `temp-${generateId()}`, name: 'Globex', slug: acme.slug }], headers });
    await expectRejection(create, 429, 'too_many_requests');
    await expectRejection(await call(updateOrganization, { path, body: { slug: acme.slug }, headers }), 429, 'too_many_requests');

    // An update without a slug looks up nothing and spends nothing (positive control).
    expect((await call(updateOrganization, { path, body: { name: 'Renamed' }, headers })).response.status).toBe(200);
  });

  it('must not resume looking up addresses via check-email inside the hour, when a block shorter than it would end', async () => {
    const ip = randomIp();
    const known = await createTestUser(`blocked-${nanoid(6)}@security-test.com`.toLowerCase());
    const lookup = async () => (await call(checkEmail, { body: { email: known.email }, headers: fromIp(ip) })).response.status;
    const minutes = (count: number) => count * 60 * 1000;

    // 30 lookups an hour: a lookup past the budget starts no block that ends before the hour.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = Date.now();
      for (let attempt = 0; attempt < 30; attempt++) expect(await lookup()).toBe(200);

      vi.setSystemTime(start + minutes(1));
      expect(await lookup()).toBe(429);
      // A 30-minute block from that lookup would have ended here, with a second budget of 30 for the same hour.
      vi.setSystemTime(start + minutes(35));
      expect(await lookup()).toBe(429);
      vi.setSystemTime(start + minutes(59));
      expect(await lookup()).toBe(429);

      // Lookups resume with the next hour (positive control).
      vi.setSystemTime(start + minutes(61));
      expect(await lookup()).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("must not keep guessing many accounts' second factors from one IP via totp-verification", async () => {
    const ip = randomIp();
    const submitCodeFrom = async (from: string, code: string) => {
      const user = await createTotpUser(`totp-ip-${nanoid(8)}@security-test.com`);
      const Cookie = authCookie('mfa-challenge', await createMfaToken(user));
      return (await call(signInWithTotp, { body: { code }, headers: { ...fromIp(from), Cookie } })).response;
    };

    // One wrong code for each of five accounts: every account's own budget stays far from its limit.
    for (let account = 0; account < 5; account++) expect((await submitCodeFrom(ip, wrongTotpCode())).status).toBe(401);

    // The address is spent: rejected even with the right code of yet another account.
    const blocked = await submitCodeFrom(ip, totpCode());
    expect(blocked.status).toBe(429);
    expect(cookieChange(blocked, 'session')).toBeUndefined();

    // Another address is unaffected (positive control).
    expect((await submitCodeFrom(randomIp(), totpCode())).status).toBe(204);
  });

  it('lets people behind one address keep signing in with a second factor: a code that verifies ends the failure series', async () => {
    const ip = randomIp();
    const submitCodeFrom = async (code: string) => {
      const user = await createTotpUser(`totp-shared-${nanoid(8)}@security-test.com`);
      const Cookie = authCookie('mfa-challenge', await createMfaToken(user));
      return (await call(signInWithTotp, { body: { code }, headers: { ...fromIp(ip), Cookie } })).response.status;
    };

    for (let attempt = 0; attempt < 4; attempt++) expect(await submitCodeFrom(wrongTotpCode())).toBe(401);
    expect(await submitCodeFrom(totpCode())).toBe(204);
    for (let attempt = 0; attempt < 4; attempt++) expect(await submitCodeFrom(wrongTotpCode())).toBe(401);
  });

  it("must not keep guessing one account's authenticator codes from many IPs via totp-verification", async () => {
    const user = await createTotpUser(`totp-spread-${nanoid(8)}@security-test.com`);
    const cookie = authCookie('mfa-challenge', await createMfaToken(user));

    // One wrong code from each of five addresses: every IP budget stays far from its limit.
    for (let attempt = 0; attempt < 5; attempt++) {
      const { response } = await call(signInWithTotp, { body: { code: wrongTotpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
      expect(response.status).toBe(401);
    }

    // The account's own budget is spent: rejected even with the right code, from yet another address.
    const { response } = await call(signInWithTotp, { body: { code: totpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
    expect(response.status).toBe(429);
    expect(cookieChange(response, 'session')).toBeUndefined();
    // The owner hears of it once, when the budget ran out.
    expect(lockoutEmailsTo(user.email)).toHaveLength(1);
  });

  it('lets the owner through from many IPs before the account budget runs out (positive control)', async () => {
    const user = await createTotpUser(`totp-spread-ok-${nanoid(8)}@security-test.com`);
    const cookie = authCookie('mfa-challenge', await createMfaToken(user));

    for (let attempt = 0; attempt < 4; attempt++) {
      const { response } = await call(signInWithTotp, { body: { code: wrongTotpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
      expect(response.status).toBe(401);
    }
    const { response } = await call(signInWithTotp, { body: { code: totpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
    expect(response.status).toBe(204);
    expect(lockoutEmailsTo(user.email)).toHaveLength(0);
  });

  it("must not check more of one account's codes than its budget via a parallel burst", async () => {
    const user = await createTotpUser(`totp-burst-${nanoid(8)}@security-test.com`);
    const cookie = authCookie('mfa-challenge', await createMfaToken(user));

    // Twenty parallel attempts overlap enough that a budget counted by read-then-write lets more through.
    const statuses = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const { response } = await call(signInWithTotp, { body: { code: wrongTotpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
        return response.status;
      }),
    );
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(15);
    expect(lockoutEmailsTo(user.email)).toHaveLength(1);

    const { response } = await call(signInWithTotp, { body: { code: totpCode() }, headers: { ...fromIp(randomIp()), Cookie: cookie } });
    expect(response.status).toBe(429);
    expect(cookieChange(response, 'session')).toBeUndefined();
  });

  it("must not keep one account's TOTP checks locked in a process after the lockout ended in the database", async () => {
    const user = await createTotpUser(`totp-ended-${nanoid(8)}@security-test.com`);
    const cookie = authCookie('mfa-challenge', await createMfaToken(user));
    const attempt = async (code: string) =>
      (await call(signInWithTotp, { body: { code }, headers: { ...fromIp(randomIp()), Cookie: cookie } })).response;

    for (let failure = 0; failure < 5; failure++) expect((await attempt(wrongTotpCode())).status).toBe(401);
    expect((await attempt(totpCode())).status).toBe(429);

    // The lockout runs out in the database, which every process reads.
    await getMaintenanceDb('rate limit test')
      .update(rateLimitsTable)
      .set({ expire: new Date(Date.now() - 1000) })
      .where(eq(rateLimitsTable.key, `totpAccount:userId:${user.id}`));

    const response = await attempt(totpCode());
    expect(response.status).toBe(204);
    expect(cookieChange(response, 'session')).toBe('set');
    expect(lockoutEmailsTo(user.email)).toHaveLength(1);
  });

  it('responds to a browser navigation past its budget with a redirect to the error page, never JSON', async () => {
    const ip = randomIp();
    /** A token link opened with a guessed token: a failure the link's budget counts. */
    const open = async () => (await call(openLinkToken, { path: { kind: 'invitation', token: nanoid(40) }, headers: fromIp(ip) })).response;

    for (let attempt = 0; attempt < 10; attempt++) expect((await open()).status).not.toBe(429);
    // Tests read the rejection as JSON, like every other error.
    expect((await open()).status).toBe(429);

    const testMode = appConfig.mode;
    onTestFinished(() => {
      Reflect.set(appConfig, 'mode', testMode);
    });
    Reflect.set(appConfig, 'mode', 'development');
    const rejected = await open();
    expect(rejected.status).toBe(302);
    const location = new URL(rejected.headers.get('location') ?? '', appConfig.frontendUrl);
    expect(location.pathname).toBe('/auth/error');
    expect(location.searchParams.get('error')).toBe('too_many_requests');
    expect(rejected.headers.get('retry-after')).not.toBeNull();
  });

  it('must not grow the limiter table or read on past the budget via LTI key sets of ever new connection ids from one address', async () => {
    onTestFinished(overrideConfig(appConfig, { enabledAuthMethods: [...appConfig.enabledAuthMethods, 'lti'] }));
    const ip = randomIp();
    const read = async () => (await call(getLtiKeySet, { path: { connectionId: generateId() }, headers: fromIp(ip) })).response.status;
    const { points } = ltiKeySetLimiter.buckets[0].limits;

    for (let attempt = 0; attempt < points; attempt++) expect(await read()).toBe(404);
    expect(await read()).toBe(429);
    const buckets = await getMaintenanceDb('rate limit test')
      .select()
      .from(rateLimitsTable)
      .where(like(rateLimitsTable.key, `ltiKeySet_limit:%${keyPartOf('ip', ip)}%`));
    expect(buckets).toHaveLength(1);
  });
});
