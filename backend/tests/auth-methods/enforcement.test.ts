// review status:unreviewed

import {
  createTotp,
  generatePasskeyChallenge,
  generateTotpKey,
  openLinkToken,
  signInWithTotp,
  startGithubOAuth,
  startGoogleOAuth,
  startMicrosoftOAuth,
  toggleMfa,
} from 'sdk';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultHeaders } from '../fixtures';
import { authCookie, createMfaToken, createTestSession, createTestUser, createTotpUser, type ErrorResponse, expectRefusal } from '../helpers';
import { passkeySignIn } from '../security/helpers';
import { softwarePasskey } from '../software-passkey';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

afterEach(async () => {
  await clearDatabase();
});

describe('oauth method disabled', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['passkey', 'totp'], enabledOAuthProviders: [], selfRegistration: true });
  });
  const call = await createAppClient();

  it.each([
    { provider: 'github', fn: startGithubOAuth },
    { provider: 'google', fn: startGoogleOAuth },
    { provider: 'microsoft', fn: startMicrosoftOAuth },
  ])('should reject $provider OAuth initiation', async ({ provider, fn }) => {
    const { response: res, error } = await call(fn, { query: {}, headers: defaultHeaders });
    await expectRefusal({ response: res, error }, 400, 'unsupported_oauth');
    expect((error as ErrorResponse).authMethod).toBe(provider);
  });
});

describe('oauth provider configuration', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['oauth'], enabledOAuthProviders: ['github'], selfRegistration: true });
  });
  const call = await createAppClient();

  it('sends the browser to the enabled GitHub provider (positive control)', async () => {
    const { response: res } = await call(startGithubOAuth, { query: {}, headers: defaultHeaders });
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.origin).toBe('https://github.com');
    expect(location.searchParams.get('state')).toBeTruthy();
  });

  it.each([
    { provider: 'google', fn: startGoogleOAuth },
    { provider: 'microsoft', fn: startMicrosoftOAuth },
  ])('should reject disabled $provider provider', async ({ provider, fn }) => {
    const { response: res, error } = await call(fn, { query: {}, headers: defaultHeaders });
    await expectRefusal({ response: res, error }, 400, 'unsupported_oauth');
    expect((error as ErrorResponse).authMethod).toBe(provider);
  });
});

describe('passkey method disabled', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['oauth', 'totp'], selfRegistration: true });
  });
  const call = await createAppClient();

  it('should reject passkey generation', async () => {
    const { response: res, error } = await call(generatePasskeyChallenge, { body: { purpose: 'registration' }, headers: defaultHeaders });
    await expectRefusal({ response: res, error }, 400, 'forbidden_auth_method');
  });

  it('should reject passkey authentication', async () => {
    const refused = await passkeySignIn(softwarePasskey().assert('a-challenge'), '');
    await expectRefusal(refused, 400, 'forbidden_auth_method');
  });
});

describe('totp method disabled', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['oauth', 'passkey'], selfRegistration: true });
  });
  const call = await createAppClient();

  // Signed in: the refusal must come from the method, not from the missing session.
  it('must not start TOTP enrollment via generateTotpKey while TOTP is off', async () => {
    const user = await createTestUser('totp-off@example.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

    const generated = await call(generateTotpKey, { headers });
    await expectRefusal(generated, 400, 'forbidden_auth_method');

    const created = await call(createTotp, { body: { code: '123456' }, headers });
    await expectRefusal(created, 400, 'forbidden_auth_method');
  });

  it('must not turn on MFA while TOTP is off', async () => {
    const user = await createTotpUser('totp-off-mfa@example.com');
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const { response: res, error } = await call(toggleMfa, { body: { mfaRequired: true }, headers });
    await expectRefusal({ response: res, error }, 400, 'forbidden_auth_method');
  });

  it('should reject TOTP verification', async () => {
    const { response: res, error } = await call(signInWithTotp, { body: { code: '123456' }, headers: defaultHeaders });
    await expectRefusal({ response: res, error }, 400, 'forbidden_auth_method');
  });
});

describe('all methods disabled', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: [], selfRegistration: true });
  });
  const call = await createAppClient();

  it('should reject OAuth attempts', async () => {
    const { response: res, error } = await call(startGithubOAuth, { query: {}, headers: defaultHeaders });
    await expectRefusal({ response: res, error }, 400, 'unsupported_oauth');
  });

  it('should reject passkey attempts', async () => {
    const refused = await passkeySignIn(softwarePasskey().assert('a-challenge'), '');
    await expectRefusal(refused, 400, 'forbidden_auth_method');
  });
});

describe('passkey method disabled as a second factor', () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['oauth', 'totp', 'magic'], selfRegistration: true });
  });

  it('must not verify a second factor with a passkey while passkeys are off', async () => {
    const user = await createTestUser('passkey-off-mfa@example.com');
    const mfaCookie = authCookie('mfa-challenge', await createMfaToken(user));
    const refused = await passkeySignIn(softwarePasskey().assert('a-challenge'), mfaCookie, 'mfa');
    await expectRefusal(refused, 400, 'forbidden_auth_method');
  });
});

describe('magic method disabled', async () => {
  beforeAll(() => {
    setTestConfig({ enabledAuthMethods: ['passkey', 'totp'], selfRegistration: true });
  });
  const call = await createAppClient();

  // The invoke route serves every link kind, so only a magic link checks the magic switch.
  it('must not open a magic link while magic links are off', async () => {
    const refused = await call(openLinkToken, { path: { kind: 'magic', token: 'any' }, headers: defaultHeaders });
    await expectRefusal(refused, 400, 'forbidden_auth_method');
  });

  it('opens other link kinds while magic links are off (positive control)', async () => {
    const { response, error } = await call(openLinkToken, { path: { kind: 'invitation', token: 'any' }, headers: defaultHeaders });
    expect((error as ErrorResponse | undefined)?.type).not.toBe('forbidden_auth_method');
    expect(response.status).not.toBe(400);
  });
});
