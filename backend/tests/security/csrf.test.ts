import { appConfig } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { onBackendModuleRegister } from '#/lib/module';
import { createTestUser, expectRefusal, insertTestSession, sessionRow } from '../helpers';
import { clearSecurityTestData } from './helpers';

/**
 * The browser sends the session cookie with every request to the app, a form another site posts included. The CSRF
 * middleware refuses such a post by its Origin before any handler runs, so the cookie is authority from the app's own
 * pages only. (A JSON request needs no check: another origin cannot send one without a CORS grant, and there is none.)
 */
describe('cross-site form posts', async () => {
  const { baseApp: app } = await import('#/routes');

  afterEach(async () => await clearSecurityTestData());

  /** A form post carrying the session cookie, as a page on `origin` submits it; undefined sends no Origin header. */
  const formPost = (path: string, cookie: string, origin?: string) =>
    app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, ...(origin === undefined ? {} : { Origin: origin }) },
      body: '',
    });

  it.each([
    ['another site', 'https://evil.example'],
    ['a page that names no origin', undefined],
  ])('must not sign the user out via a form posted from %s', async (_source, origin) => {
    const user = await createTestUser('csrf-target@security-test.com');
    const { id, cookie } = await insertTestSession(user);

    const response = await formPost('/auth/sign-out', cookie, origin);
    await expectRefusal(response, 403, 'forbidden');
    // The handler never ran: the session stands and its cookie was left alone.
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await sessionRow(id)).revokedAt).toBeNull();
  });

  /**
   * Every `crossSiteRequests` declaration of the template's modules (`owner: 'cella'`), by module: what proves the
   * request in place of the CSRF check, the form posts it admits and a sibling it must not admit. An app's own modules
   * (`owner: 'app'`) are its own test's to examine.
   */
  const examined: Record<string, { proof: string; admits: string[]; refuses: string[] }[]> = {
    notifications: [
      {
        proof: "a mail provider's one-click unsubscribe (RFC 8058) carries no Origin; the HMAC token in its URL names the user",
        admits: ['/notifications/unsubscribe'],
        refuses: ['/notifications:resubscribe'],
      },
    ],
    auth: [
      {
        proof: "an LTI platform's login initiation and launch are cross-site form posts; a one-use nonce and the frame's value hold them",
        admits: ['/auth/lti/login', '/auth/lti/launch'],
        refuses: ['/auth/lti/finish'],
      },
    ],
    bundles: [
      {
        proof: "Transloadit's notification carries no Origin; its signature with the account secret and the volume's token prove it",
        admits: ['/tenants/t1/organizations/o1/bundles:notify'],
        refuses: ['/tenants/t1/organizations/o1/bundles/b1:refresh'],
      },
    ],
  };

  it("examines every cross-site request the template's modules declare: a new one is examined here before it ships", () => {
    const declared: Record<string, number> = {};
    onBackendModuleRegister((module) => {
      if (module.owner === 'cella' && module.crossSiteRequests?.length) declared[module.name] = module.crossSiteRequests.length;
    });
    expect(declared).toEqual(Object.fromEntries(Object.entries(examined).map(([name, entries]) => [name, entries.length])));
  });

  const entries = Object.values(examined).flat();

  it.each(entries.flatMap(({ admits }) => admits))('lets a form posted from another site reach %s, a declared cross-site request', async (path) => {
    const user = await createTestUser('csrf-declared@security-test.com');
    const { cookie } = await insertTestSession(user);

    const response = await formPost(path, cookie, 'https://evil.example');
    expect(response.status).not.toBe(403);
  });

  it.each(entries.flatMap(({ refuses }) => refuses))(
    'must not let a form posted from another site reach %s, which no module declares',
    async (path) => {
      const user = await createTestUser('csrf-undeclared@security-test.com');
      const { cookie } = await insertTestSession(user);

      await expectRefusal(await formPost(path, cookie, 'https://evil.example'), 403, 'forbidden');
    },
  );

  it('signs the user out via a form posted from the app itself (positive control)', async () => {
    const user = await createTestUser('csrf-own@security-test.com');
    const { id, cookie } = await insertTestSession(user);

    const response = await formPost('/auth/sign-out', cookie, appConfig.frontendUrl);
    expect(response.status).toBe(204);
    expect((await sessionRow(id)).revokedAt).not.toBeNull();
  });
});
