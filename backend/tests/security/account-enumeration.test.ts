// review:unreviewed

import { eq, inArray, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { zApiError, zGeneratePasskeyChallengeResponse } from 'sdk/zod.gen';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { recordDevice } from '#/modules/auth/core/devices/operations/record-device';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { accountExistsEmail, magicLinkEmail, submissionResponseEmail } from '../../emails';
import { defaultHeaders } from '../fixtures';
import { authCookie, createTestUser, emailsTo, insertPasskey, maintenanceDb, waitForEmail } from '../helpers';
import { softwarePasskey } from '../software-passkey';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, passkeyChallenge } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp', 'magic'] });

const setSelfRegistration = (open: boolean) => {
  setTestConfig({ selfRegistration: open });
  onTestFinished(() => setTestConfig({ selfRegistration: false }));
};

const waitingWrites = async (table: string) => {
  const { rows } = await maintenanceDb.execute<{ waiting: number }>(
    sql`select count(*)::int as waiting from pg_locks join pg_stat_activity using (pid) where not granted and datname = current_database() and relation = to_regclass(${table})`,
  );
  return rows[0].waiting;
};

/**
 * Sends `request` while every write to `table` waits on a lock this test holds; reads go on.
 * @returns The status returned before the request's write passed the lock, or undefined when the response waited for it.
 */
async function respondsWhileWriteWaits(table: 'tokens' | 'submissions', request: () => Response | Promise<Response>) {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked = () => {};
  const isLocked = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const hold = maintenanceDb.transaction(async (tx) => {
    await tx.execute(sql.raw(`LOCK TABLE ${table} IN SHARE MODE`));
    locked();
    await released;
  });

  let returned: number | undefined;
  try {
    await Promise.race([isLocked, hold]);
    const sent = Promise.resolve(request()).then((response) => {
      returned = response.status;
    });
    await vi.waitFor(async () => expect(await waitingWrites(table)).toBe(1));
    const respondedFirst = returned;
    release();
    await sent;
    return respondedFirst;
  } finally {
    release();
    await hold;
  }
}

afterEach(async () => await clearSecurityTestData());

/** A visitor who types someone's address on any public page gets the same response as for an address nobody holds. */
describe('Account enumeration', async () => {
  const { apiApp: app } = await import('#/routes');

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

  /** The response without its challenge, which differs every time; a member its schema lacks stays in. */
  const challengeShape = async (res: Response) => {
    const { challenge: _challenge, ...rest } = zGeneratePasskeyChallengeResponse.loose().parse(await res.json());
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

    /** Signs a fresh challenge with a passkey no account holds and sends it with `email`. */
    const signInAs = async (email: string) => {
      const { challenge, cookie } = await passkeyChallenge('authentication');
      const res = await post(
        '/auth/sign-in-with-passkey',
        { purpose: 'authentication', email, assertion: softwarePasskey().assert(challenge) },
        cookie,
      );
      const { type } = zApiError.parse(await res.json());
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
      const res = await post('/submissions', { email, kind: 'waitlist', message: null });
      return { status: res.status, body: await res.text() };
    };

    const forAccount = await join(account.email);
    const forStranger = await join(stranger);
    const forRepeat = await join(stranger);
    expect(forAccount).toEqual(forStranger);
    expect(forRepeat).toEqual(forStranger);
    expect(forStranger).toEqual({ status: 204, body: '' });

    // The difference reaches only the inboxes, after the response.
    await waitForEmail(() => expect(emailsTo(stranger).map(({ template }) => template)).toEqual([submissionResponseEmail]));
    await waitForEmail(() => expect(emailsTo(account.email).map(({ template }) => template)).toEqual([accountExistsEmail]));
    const waitlisted = await db
      .select({ email: submissionsTable.email })
      .from(submissionsTable)
      .where(inArray(submissionsTable.email, [account.email, stranger]));
    expect(waitlisted).toEqual([{ email: stranger }]);
  });

  it('must not wait for the submission row before responding to the waitlist form', async () => {
    const stranger = `nobody-${nanoid(8)}@security-test.com`.toLowerCase();

    // An address with an account stores no row. A response that waited for the row would come later for a stranger.
    const status = await respondsWhileWriteWaits('submissions', () => post('/submissions', { email: stranger, kind: 'waitlist', message: null }));
    expect(status).toBe(204);

    // Stored once the write gets through (positive control).
    await waitForEmail(() => expect(emailsTo(stranger).map(({ template }) => template)).toEqual([submissionResponseEmail]));
    expect(await db.select({ email: submissionsTable.email }).from(submissionsTable).where(eq(submissionsTable.email, stranger))).toEqual([
      { email: stranger },
    ]);
  });

  it("must not wait for the account's token before responding to a magic-link request", async () => {
    // Closed registration: only an account's address gets a token. A response that waited for it would come later.
    setSelfRegistration(false);
    const { account } = await accountAndStranger();

    const status = await respondsWhileWriteWaits('tokens', () => post('/auth/send-magic-link', { email: account.email }));
    expect(status).toBe(204);

    // The link goes out once the write gets through (positive control).
    await waitForEmail(() => expect(emailsTo(account.email).map(({ template }) => template)).toEqual([magicLinkEmail]));
    expect(await db.select({ userId: tokensTable.userId }).from(tokensTable).where(eq(tokensTable.email, account.email))).toEqual([
      { userId: account.id },
    ]);
  });
});
