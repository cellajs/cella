// review:unreviewed

import { listTenants, signInWithTotp } from 'sdk';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { env } from '#/env';
import { defaultHeaders, overrideConfig } from '../fixtures';
import {
  authCookie,
  cookieChange,
  createMfaToken,
  createSystemAdminUser,
  createTestSession,
  createTotpUser,
  expectRejection,
  grantSystemAdmin,
  totpCode,
  wrongTotpCode,
} from '../helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const allowlistedIp = '10.0.0.1';
const otherIp = '10.0.0.2';

// The suite allows every address; here only one may use system-admin rights.
overrideConfig(env, { SYSTEM_ADMIN_IP_ALLOWLIST: allowlistedIp });

afterEach(async () => await clearSecurityTestData());

describe('System-admin rights follow the request address', async () => {
  const call = await createAppClient();

  /** A system admin's reader of the tenants list, a system route, from a given address. */
  const setup = async () => {
    const admin = await createSystemAdminUser('sysadmin@example.com');
    const cookie = await createTestSession(admin);
    const headersFrom = (ip: string) => ({ ...defaultHeaders, 'x-forwarded-for': ip, Cookie: cookie });
    const readTenants = (ip: string) => call(listTenants, { query: {}, headers: headersFrom(ip) });
    return { readTenants };
  };

  it('must not grant system-admin scope via a session cached from the allowlisted address', async () => {
    const { readTenants } = await setup();

    // Authenticated from the allowlisted address, which also caches the session.
    const allowlisted = await readTenants(allowlistedIp);
    expect(allowlisted.response.status).toBe(200);

    const elsewhere = await readTenants(otherIp);
    await expectRejection(elsewhere, 403, 'no_sysadmin');

    const back = await readTenants(allowlistedIp);
    expect(back.response.status).toBe(200);
  });

  it('keeps system-admin scope on the allowlisted address after a first request from elsewhere', async () => {
    const { readTenants } = await setup();

    // Authenticated from another address first, which caches the session there.
    const elsewhere = await readTenants(otherIp);
    await expectRejection(elsewhere, 403, 'no_sysadmin');

    const allowlisted = await readTenants(allowlistedIp);
    expect(allowlisted.response.status).toBe(200);
  });

  // With the admin's mailbox, a sign-in from any address would otherwise spend the admin's code budget.
  it("must not check a second-factor code for a system admin's sign-in from another address", async () => {
    setTestConfig({ enabledAuthMethods: ['passkey', 'totp'] });
    onTestFinished(() => setTestConfig({ enabledAuthMethods: ['passkey'] }));
    const admin = await createTotpUser('sysadmin@example.com');
    await grantSystemAdmin(admin);
    const mfaCookie = authCookie('mfa-challenge', await createMfaToken(admin));
    const totpSignIn = (code: string, ip: string) =>
      call(signInWithTotp, { body: { code }, headers: { ...defaultHeaders, 'x-forwarded-for': ip, Cookie: mfaCookie } });

    // More wrong codes than an hour allows: none is counted.
    for (let attempt = 0; attempt < 6; attempt++) await expectRejection(await totpSignIn(wrongTotpCode(), otherIp), 403, 'system_access_forbidden');

    const signedIn = await totpSignIn(totpCode(), allowlistedIp);
    expect(signedIn.response.status).toBe(204);
    expect(cookieChange(signedIn.response, 'session')).toBe('set');
  });

  // `sysAdminGuard` reads `isSystemAdmin`, which `userGuard` derives from the request address.
  it('must not open a system route to a system admin calling from another address', async () => {
    const { readTenants } = await setup();

    await expectRejection(await readTenants(otherIp), 403, 'no_sysadmin');
    expect((await readTenants(allowlistedIp)).response.status).toBe(200);
  });
});
