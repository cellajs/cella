// review status:unreviewed

import { eq, inArray, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { recordDevice } from '#/modules/auth/core/devices/operations/record-device';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { transformGithubProfile } from '#/modules/auth/flows/oauth/helpers/provider-profile';
import { requestsTable } from '#/modules/requests/requests-db';
import { accountExistsEmail, magicLinkEmail, requestResponseEmail } from '../../emails';
import { defaultHeaders } from '../fixtures';
import {
  adminDb,
  authCookie,
  createTestOrganization,
  createTestUser,
  emailsTo,
  insertPasskey,
  insertTestSession,
  insertTestToken,
  waitForEmail,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { softwarePasskey } from '../software-passkey';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, passkeyChallenge } from './helpers';

// GitHub's code exchange succeeds, and its profile is the one each test hands `transformGithubProfile`.
vi.mock('#/modules/auth/flows/oauth/helpers/providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#/modules/auth/flows/oauth/helpers/providers')>()),
  githubAuth: { validateAuthorizationCode: vi.fn(async () => ({ accessToken: 'provider-access-token' })) },
}));
vi.mock('#/modules/auth/flows/oauth/helpers/provider-profile', () => ({ transformGithubProfile: vi.fn(), transformOidcClaims: vi.fn() }));

setTestConfig({ enabledAuthMethods: ['passkey', 'totp', 'magic', 'oauth'], enabledOAuthProviders: ['github'] });

const setSelfRegistration = (open: boolean) => {
  setTestConfig({ selfRegistration: open });
  onTestFinished(() => setTestConfig({ selfRegistration: false }));
};

const waitingWrites = async (table: string) => {
  const { rows } = await adminDb.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from pg_locks join pg_stat_activity using (pid) where not granted and datname = current_database() and relation = to_regclass(${table})`,
  );
  return rows[0].waiting;
};

/**
 * Sends `request` while every write to `table` waits on a lock this test holds; reads go on.
 * @returns The status answered before the request's write passed the lock, or undefined when the answer waited for it.
 */
async function answerWhileWriteWaits(table: 'tokens' | 'requests', request: () => Response | Promise<Response>) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked = () => {};
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const hold = adminDb.transaction(async (tx) => {
    await tx.execute(sql.raw(`LOCK TABLE ${table} IN SHARE MODE`));
    locked();
    await released;
  });

  let answered: number | undefined;
  try {
    await Promise.race([isLocked, hold]);
    const sent = Promise.resolve(request()).then((response) => {
      answered = response.status;
    });
    await vi.waitFor(async () => expect(await waitingWrites(table)).toBe(1));
    const answeredFirst = answered;
    release();
    await sent;
    return answeredFirst;
  } finally {
    release();
    await hold;
  }
}

afterEach(async () => await clearSecurityTestData());

/** A visitor who types someone's address on any public page gets the same answer as for an address nobody holds. */
describe('Account enumeration', async () => {
  const { baseApp: app } = await import('#/routes');

  /** A raw JSON request: the SDK drops body fields its schema lacks, and these tests send them on purpose. */
  const post = (path: string, body: unknown, cookie?: string) =>
    app.request(path, {
      method: 'POST',
      headers: { ...defaultHeaders, ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });

  async function accountAndStranger() {
    const account = await createTestUser(`holder-${nanoid(8)}@security-test.com`.toLowerCase());
    await insertPasskey(account);
    return { account, stranger: `nobody-${nanoid(8)}@security-test.com`.toLowerCase() };
  }

  /** The answer without its challenge, which differs every time. */
  const challengeShape = async (res: Response) => {
    const { challenge: _challenge, ...rest } = (await res.json()) as { challenge: string };
    return { status: res.status, ...rest };
  };

  it('must not learn whether an address has an account via the passkey challenge', async () => {
    const { account, stranger } = await accountAndStranger();

    const forAccount = await challengeShape(await post('/auth/generate-passkey-challenge', { purpose: 'authentication', email: account.email }));
    const forStranger = await challengeShape(await post('/auth/generate-passkey-challenge', { purpose: 'authentication', email: stranger }));

    expect(forAccount).toEqual(forStranger);
    expect(forAccount).toEqual({ status: 200, credentials: [] });
  });

  it('must not learn whether an address has an account via the passkey sign-in', async () => {
    const { account, stranger } = await accountAndStranger();

    /** Answers a fresh challenge with a passkey no account holds, naming `email`. */
    const signInAs = async (email: string) => {
      const { challenge, cookie } = await passkeyChallenge('authentication');
      const res = await post(
        '/auth/sign-in-with-passkey',
        { purpose: 'authentication', email, assertion: softwarePasskey().assert(challenge) },
        cookie,
      );
      const { type } = (await res.json()) as { type?: string };
      return { status: res.status, type };
    };

    const forAccount = await signInAs(account.email);
    const forStranger = await signInAs(stranger);
    expect(forAccount).toEqual(forStranger);
    expect(forAccount.status).toBe(404);
  });

  const checkEmail = async (email: string, cookie?: string) => {
    const res = await post('/auth/check-email', { email }, cookie);
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };

  const browserOf = async (...accounts: { id: string }[]) => {
    const deviceId = nanoid(24);
    for (const account of accounts) await recordDevice(account.id, deviceId);
    return authCookie('device-id', deviceId, 400 * 24 * 60 * 60);
  };

  it('must not learn whether an address has an account via check-email from an unrecognized browser', async () => {
    const { account, stranger } = await accountAndStranger();
    // The account holder signed in on their own browser: the account has a devices row for that browser only.
    await browserOf(account);

    expect(await checkEmail(account.email)).toEqual(await checkEmail(stranger));

    const prober = await createTestUser(`prober-${nanoid(8)}@security-test.com`.toLowerCase());
    const proberBrowser = await browserOf(prober);
    const forAccount = await checkEmail(account.email, proberBrowser);
    expect(forAccount).toEqual(await checkEmail(stranger, proberBrowser));
    expect(forAccount).toEqual({ status: 200, body: { recognized: false } });
  });

  it('tells a browser that signed in to the address before that it has an account (positive control)', async () => {
    const { account, stranger } = await accountAndStranger();
    const ownBrowser = await browserOf(account);

    expect(await checkEmail(account.email, ownBrowser)).toEqual({ status: 200, body: { recognized: true } });
    expect(await checkEmail(stranger, ownBrowser)).toEqual({ status: 200, body: { recognized: false } });
  });

  it('must not learn whether an address has an account via the waitlist form', async () => {
    const { account, stranger } = await accountAndStranger();
    const join = async (email: string) => {
      const res = await post('/requests', { email, kind: 'waitlist', message: null });
      return { status: res.status, body: await res.text() };
    };

    const forAccount = await join(account.email);
    const forStranger = await join(stranger);
    const forRepeat = await join(stranger);
    expect(forAccount).toEqual(forStranger);
    expect(forRepeat).toEqual(forStranger);
    expect(forStranger).toEqual({ status: 204, body: '' });

    // The difference reaches only the inboxes, after the answer.
    await waitForEmail(() => expect(emailsTo(stranger).map(({ template }) => template)).toEqual([requestResponseEmail]));
    await waitForEmail(() => expect(emailsTo(account.email).map(({ template }) => template)).toEqual([accountExistsEmail]));
    const waitlisted = await db
      .select({ email: requestsTable.email })
      .from(requestsTable)
      .where(inArray(requestsTable.email, [account.email, stranger]));
    expect(waitlisted).toEqual([{ email: stranger }]);
  });

  it('must not wait for the request row before answering the waitlist form', async () => {
    const stranger = `nobody-${nanoid(8)}@security-test.com`.toLowerCase();

    // An address with an account stores no row, so an answer that waited for the row would come later for a stranger.
    const answered = await answerWhileWriteWaits('requests', () => post('/requests', { email: stranger, kind: 'waitlist', message: null }));
    expect(answered).toBe(204);

    // Stored once the write gets through (positive control).
    await waitForEmail(() => expect(emailsTo(stranger).map(({ template }) => template)).toEqual([requestResponseEmail]));
    expect(await db.select({ email: requestsTable.email }).from(requestsTable).where(eq(requestsTable.email, stranger))).toEqual([
      { email: stranger },
    ]);
  });

  it("must not wait for the account's token before answering a magic-link request", async () => {
    // Closed registration: only an account's address gets a token, so an answer that waited for it would come later.
    setSelfRegistration(false);
    const { account } = await accountAndStranger();

    const answered = await answerWhileWriteWaits('tokens', () => post('/auth/send-magic-link', { email: account.email }));
    expect(answered).toBe(204);

    // The link goes out once the write gets through (positive control).
    await waitForEmail(() => expect(emailsTo(account.email).map(({ template }) => template)).toEqual([magicLinkEmail]));
    expect(await db.select({ userId: tokensTable.userId }).from(tokensTable).where(eq(tokensTable.email, account.email))).toEqual([
      { userId: account.id },
    ]);
  });

  /** A GitHub callback for an unlinked provider account asserting `email`, verified by GitHub or only typed in. */
  const providerCallback = async (email: string, { kind = 'auth', verified = false, cookie = '' } = {}) => {
    vi.mocked(transformGithubProfile).mockReturnValueOnce({
      id: nanoid(),
      slug: 'prober',
      email,
      name: 'Prober',
      emailVerified: verified,
      givenName: 'Pro',
      familyName: 'Ber',
    });
    const state = nanoid();
    const stateCookie = authCookie('oauth-state', JSON.stringify({ state, provider: 'github', kind, codeVerifier: 'verifier' }));
    const res = await app.request(`/auth/github/callback?code=provider-code&state=${state}`, {
      headers: { ...defaultHeaders, Cookie: [stateCookie, cookie].filter(Boolean).join('; ') },
    });
    const location = res.headers.get('location');
    return { status: res.status, location, type: location ? undefined : ((await res.json()) as { type?: string }).type };
  };

  it('must not reveal whether an account holds an unverified provider address', async () => {
    const { account, stranger } = await accountAndStranger();
    const invited = `invited-${nanoid(8)}@security-test.com`.toLowerCase();
    await createInvitation({ organization: await createTestOrganization(), email: invited, createdBy: account.id });

    // Closed registration: one refusal for a held, a free and an invited address alike.
    setSelfRegistration(false);
    const closed = await providerCallback(account.email);
    expect(await providerCallback(stranger)).toEqual(closed);
    expect(await providerCallback(invited)).toEqual(closed);
    expect(closed).toEqual({ status: 403, location: null, type: 'sign_up_restricted' });

    // Open registration: a sign-up waiting on the email to the address, held or free.
    setSelfRegistration(true);
    const open = await providerCallback(account.email);
    expect(await providerCallback(stranger)).toEqual(open);
    expect(open).toEqual({ status: 302, location: `${appConfig.frontendUrl}/auth/email-verification/signup?provider=github`, type: undefined });

    // Signed in to an own account, connecting the provider account: held or free, the connect waits on the email.
    const prober = await createTestUser(`prober-${nanoid(8)}@security-test.com`.toLowerCase());
    const connectPin = async () => {
      const { id: sessionId } = await insertTestSession(prober);
      return authCookie('oauth-connect', (await insertTestToken('oauth-connect', prober, { sessionId })).raw);
    };
    const connect = await providerCallback(account.email, { kind: 'connect', cookie: await connectPin() });
    expect(await providerCallback(stranger, { kind: 'connect', cookie: await connectPin() })).toEqual(connect);
    expect(connect).toMatchObject({ status: 302, location: `${appConfig.frontendUrl}/auth/email-verification/connect?provider=github` });

    // An address GitHub verified is its holder's: they are told to sign in and connect from there (positive control).
    expect(await providerCallback(account.email, { verified: true })).toEqual({ status: 409, location: null, type: 'oauth_email_exists' });
  });
});
