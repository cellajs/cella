// review status:unreviewed

import { createHmac } from 'node:crypto';
import { nanoid } from 'nanoid';
import { getMe } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { authCookieName, sealAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { defaultHeaders } from '../fixtures';
import { authCookie, createTestUser, insertTestSession } from '../helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData } from './helpers';

const sessionContentFor = async (user: { id: string }) => (await insertTestSession(user)).token;

/** Every mode signs cookies over their name and expiry: an unsigned, transplanted or expired cookie reads as none. */
describe('cookie integrity', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  const meWith = (cookie: string) => call(getMe, { headers: { ...defaultHeaders, Cookie: cookie } });

  it('must not authenticate an unsigned session cookie', async () => {
    const user = await createTestUser(`cookie-${nanoid(6)}@security-test.com`.toLowerCase());
    const content = await sessionContentFor(user);

    const { response } = await meWith(`${authCookieName('session')}=${content}`);
    expect(response.status).toBe(401);
  });

  it('must not authenticate a value signed for another cookie', async () => {
    const user = await createTestUser(`cookie-${nanoid(6)}@security-test.com`.toLowerCase());
    const content = await sessionContentFor(user);

    // What a public endpoint hands out, e.g. a passkey challenge, carries a valid signature for its own name only.
    const transplanted = sealAuthCookie('passkey-challenge', content, 60 * 60);
    const { response } = await meWith(`${authCookieName('session')}=${encodeURIComponent(transplanted)}`);
    expect(response.status).toBe(401);
  });

  it('reads back a cookie sealed with a max age in fractions of a second (positive control)', async () => {
    const user = await createTestUser(`cookie-${nanoid(6)}@security-test.com`.toLowerCase());
    const content = await sessionContentFor(user);

    // A lifetime taken from a stored expiry is measured in milliseconds.
    const { response } = await meWith(authCookie('session', content, 3599.5));
    expect(response.status).toBe(200);
  });

  it('must not authenticate a session cookie past its max age', async () => {
    const user = await createTestUser(`cookie-${nanoid(6)}@security-test.com`.toLowerCase());
    const content = await sessionContentFor(user);

    const { response } = await meWith(authCookie('session', content, -60));
    expect(response.status).toBe(401);
  });

  it('must not authenticate a value signed with a secret the app does not hold', async () => {
    const user = await createTestUser(`cookie-${nanoid(6)}@security-test.com`.toLowerCase());
    const content = await sessionContentFor(user);

    const name = `${appConfig.slug}-session-${appConfig.cookieVersion}`;
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const mac = createHmac('sha256', 'an-attacker-secret').update(`${name}\n${expiresAt}\n${content}`).digest('base64url');
    const { response } = await meWith(`${authCookieName('session')}=${encodeURIComponent(`${content}.${expiresAt}.${mac}`)}`);
    expect(response.status).toBe(401);
  });
});
