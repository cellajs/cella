// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { generateStepUpPasskeyChallenge, getStepUp, revokeMySessions, sendStepUpCode, stepUp } from 'sdk';
import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { mockUser } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { stepUpEmail } from '../../emails';
import { defaultHeaders } from '../fixtures';
import {
  authCookie,
  createMfaToken,
  createTestUser,
  createTotpUser,
  expectRejection,
  insertPasskey,
  insertTestSession,
  sentEmails,
  sessionRow,
  tokenRowOf,
  totpCode,
  wrongTotpCode,
} from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData, issuedChallenge, passkeyChallenge } from './helpers';
import { askStepUpCode, asSession, insertStaleSession, keepCookiesOf, type TestSession } from './session-helpers';

setTestConfig({ enabledAuthMethods: ['passkey', 'totp', 'magic'] });

afterEach(async () => await clearSecurityTestData());

type StepUpKind = 'factor' | 'account' | 'enroll';

/** A step-up stamps only the session it proves presence on, and signs nobody in. */
describe('step-up', async () => {
  const call = await createAppClient();

  const stateOf = async (session: TestSession, kind: StepUpKind = 'account') =>
    dataOf(await call(getStepUp, { query: { kind }, headers: session.headers }));

  const passkeyHolder = async (label: string) => {
    const user = await createTestUser(`${label}@security-test.com`);
    return { user, passkey: await insertPasskey(user), session: await insertStaleSession(user) };
  };

  it('offers an account without a proven address nothing by email, so it can neither step up nor enroll', async () => {
    const [user] = await insertUsers({ var: { db } }, { users: [mockUser({ email: `unproven-${nanoid(6)}@security-test.com` })] });
    const session = await insertStaleSession(user);

    for (const kind of ['account', 'enroll', 'factor'] as const) expect((await stateOf(session, kind)).methods).toEqual([]);
    await expectRejection(await call(sendStepUpCode, { headers: session.headers }), 400, 'invalid_request');
    expect(sentEmails()).toHaveLength(0);
  });

  it('must not step up a session via a passkey response to a sign-in or MFA challenge', async () => {
    const { user, passkey, session } = await passkeyHolder('passkey-step-up');
    const challengeCookies = { authentication: '', mfa: authCookie('mfa-challenge', await createMfaToken(user)) };

    for (const [type, cookie] of Object.entries(challengeCookies) as ['authentication' | 'mfa', string][]) {
      const issued = await passkeyChallenge(type, cookie);
      const { error, response } = await call(stepUp, {
        body: { passkeyAssertion: passkey.assert(issued.challenge) },
        headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
      });
      await expectRejection({ response, error }, 401, 'passkey_verification_failed');
    }
    expect((await sessionRow(session.id)).steppedUpAt).toBeNull();

    // Positive control: a step-up challenge issued to this session's user.
    const issued = issuedChallenge(await call(generateStepUpPasskeyChallenge, { headers: session.headers }));
    const { response } = await call(stepUp, {
      body: { passkeyAssertion: passkey.assert(issued.challenge) },
      headers: { ...defaultHeaders, Cookie: `${session.cookie}; ${issued.cookie}` },
    });
    expect(response.status).toBe(204);
    expect(await sessionRow(session.id)).toMatchObject({ steppedUpVia: 'passkey' });
  });

  it('must not step up a session via a wrong authenticator code', async () => {
    const user = await createTotpUser('totp-step-up@security-test.com');
    const session = await insertStaleSession(user);
    expect(await stateOf(session)).toEqual({ steppedUp: false, methods: ['totp'] });

    const { error, response } = await call(stepUp, { body: { totpCode: wrongTotpCode() }, headers: session.headers });
    await expectRejection({ response, error }, 401, 'invalid_token');
    expect((await sessionRow(session.id)).steppedUpAt).toBeNull();

    const stepped = await call(stepUp, { body: { totpCode: totpCode() }, headers: session.headers });
    expect(stepped.response.status).toBe(204);
    expect(await sessionRow(session.id)).toMatchObject({ steppedUpVia: 'totp' });
    expect(await stateOf(keepCookiesOf(session, stepped.response))).toEqual({ steppedUp: true, methods: ['totp'] });
  });

  it('must not step up a copy of the session cookie made before the step-up', async () => {
    const user = await createTotpUser('copied-before-step-up@security-test.com');
    const [owner, otherDevice] = [await insertStaleSession(user), await insertStaleSession(user)];
    // A copy of the session cookie, taken before the step-up by an infostealer or a synced profile.
    const copy = asSession(owner.id, owner.cookie);
    const endOtherDevice = (session: TestSession) => call(revokeMySessions, { body: { ids: [otherDevice.id] }, headers: session.headers });

    const { response } = await call(stepUp, { body: { totpCode: totpCode() }, headers: owner.headers });
    expect(response.status).toBe(204);
    keepCookiesOf(owner, response);

    // The copy identifies the stamped session row but lacks the step-up cookie the stamp went out with.
    expect(await stateOf(copy)).toEqual({ steppedUp: false, methods: ['totp'] });
    await expectRejection(await endOtherDevice(copy), 403, 'step_up_required');
    expect((await sessionRow(otherDevice.id)).revokedAt).toBeNull();

    // Positive control: the owner's browser holds the step-up cookie and passes the guard.
    expect((await endOtherDevice(owner)).response.status).toBe(200);
    expect(await sessionRow(otherDevice.id)).toMatchObject({ revocationReason: 'other_session' });
  });

  it('must not count a platform launch or a demo as a recent sign-in, nor pass the factor kind without a factor', async () => {
    const user = await createTestUser('launched@security-test.com');
    const signedInNow = async (authMethod: 'magic' | 'lti' | 'anonymous') => {
      const { id, cookie } = await insertTestSession(user, { authMethod });
      return asSession(id, cookie);
    };

    // A sign-in moments ago stands for a user without a factor (positive control).
    expect((await stateOf(await signedInNow('magic'))).steppedUp).toBe(true);
    expect((await stateOf(await signedInNow('lti'))).steppedUp).toBe(false);
    expect((await stateOf(await signedInNow('anonymous'))).steppedUp).toBe(false);

    // With every factor method off, the factor kind has nothing to set up and never falls back to the sign-in.
    setTestConfig({ enabledAuthMethods: ['magic'] });
    onTestFinished(() => setTestConfig({ enabledAuthMethods: ['passkey', 'totp', 'magic'] }));
    expect(await stateOf(await signedInNow('magic'), 'factor')).toEqual({ steppedUp: false, methods: [] });
  });

  it('offers the emailed code to a user without a second factor while other accounts hold factors (positive control)', async () => {
    await passkeyHolder('passkey-elsewhere');
    await createTotpUser('totp-elsewhere@security-test.com');
    const user = await createTestUser('no-factor@security-test.com');
    const session = await insertStaleSession(user);

    // Only the user's own factors count.
    expect(await stateOf(session)).toEqual({ steppedUp: false, methods: ['email'] });
    expect(await stateOf(session, 'factor')).toEqual({ steppedUp: false, methods: ['enroll'] });
    await askStepUpCode(session);
    expect(vi.mocked(mailer.sendEmails)).toHaveBeenCalledOnce();
  });

  it('must not step up a session via the code emailed to another session, nor via a code used already', async () => {
    const user = await createTestUser('code-elsewhere@security-test.com');
    const [asking, other] = [await insertStaleSession(user), await insertStaleSession(user)];
    const code = await askStepUpCode(asking);

    const elsewhere = await call(stepUp, { body: { emailCode: code }, headers: other.headers });
    await expectRejection(elsewhere, 401, 'invalid_proof');
    expect((await sessionRow(other.id)).steppedUpAt).toBeNull();

    const stepped = await call(stepUp, { body: { emailCode: code }, headers: asking.headers });
    expect(stepped.response.status).toBe(204);
    expect(await sessionRow(asking.id)).toMatchObject({ steppedUpVia: 'email' });
    expect(await stateOf(keepCookiesOf(asking, stepped.response))).toEqual({ steppedUp: true, methods: ['email'] });

    await expectRejection(await call(stepUp, { body: { emailCode: code }, headers: asking.headers }), 401, 'invalid_proof');
  });

  it('must leave one active step-up code after concurrent requests', async () => {
    const user = await createTestUser('code-burst@security-test.com');
    const session = await insertStaleSession(user);

    // Ten at once: requests whose deletes all run before the others' inserts each try to store a code.
    const results = await Promise.all(Array.from({ length: 10 }, () => call(sendStepUpCode, { headers: session.headers })));
    const sent = results.filter(({ response }) => response.status === 204);
    for (const rejected of results.filter(({ response }) => response.status !== 204)) await expectRejection(rejected, 409, 'resource_already_exists');

    const codes = await db
      .select()
      .from(tokensTable)
      .where(and(eq(tokensTable.kind, 'step-up'), eq(tokensTable.sessionId, session.id)));
    expect(codes).toHaveLength(1);
    // A rejected request emails nothing, and of the emailed codes only the stored one is active.
    const emailed = sentEmails().map(({ statics }) => String(statics.code));
    expect(emailed).toHaveLength(sent.length);
    const stored = await Promise.all(emailed.map((code) => tokenRowOf('step-up', code)));
    const active = emailed.filter((_, index) => stored[index]);
    expect(active).toHaveLength(1);

    expect((await call(stepUp, { body: { emailCode: active[0] }, headers: session.headers })).response.status).toBe(204);
  });

  it('must not put the code where a lock screen or an email list shows it', () => {
    const { subject, previewText } = stepUpEmail.translate('en', { code: '482913', name: 'Emily' });
    expect(`${subject} ${previewText}`).not.toContain('482913');
  });

  it('offers a user who holds a factor, with MFA off, a new factor through the emailed code', async () => {
    const { session } = await passkeyHolder('lost-passkey');

    expect(await stateOf(session, 'factor')).toEqual({ steppedUp: false, methods: ['passkey', 'enroll'] });
    expect(await stateOf(session, 'enroll')).toEqual({ steppedUp: false, methods: ['passkey', 'email'] });
  });

  it('must not email a code to a user with MFA on', async () => {
    const user = await createTotpUser('mfa-on@security-test.com');
    const session = await insertStaleSession(user);

    await expectRejection(await call(sendStepUpCode, { headers: session.headers }), 400, 'invalid_request');
    await expectRejection(await call(stepUp, { body: { emailCode: '123456' }, headers: session.headers }), 400, 'invalid_request');
    expect(vi.mocked(mailer.sendEmails)).not.toHaveBeenCalled();
  });
});
