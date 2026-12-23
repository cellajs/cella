// review:unreviewed

import { appConfig } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { onBackendModuleRegister } from '#/lib/module';
import { createTestUser, expectRejection, insertTestSession, sessionRow } from '../helpers';
import { clearSecurityTestData } from './helpers';

/**
 * A cross-site form post carries the session cookie: the CSRF check rejects it by Origin before any handler runs.
 * A JSON request needs no check: another origin cannot send one without a CORS grant, and the API grants none.
 */
describe('cross-site form posts', async () => {
  const { baseApp: app } = await import('#/routes');

  afterEach(async () => await clearSecurityTestData());

  const formPost = (path: string, cookie: string, origin?: string) =>
    app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie, ...(origin === undefined ? {} : { Origin: origin }) },
      body: '',
    });

  it.each([
    ['another site', 'https://evil.example'],
    ['a page that specifies no origin', undefined],
  ])('must not sign the user out via a form posted from %s', async (_source, origin) => {
    const user = await createTestUser('csrf-target@security-test.com');
    const { id, cookie } = await insertTestSession(user);

    const response = await formPost('/auth/sign-out', cookie, origin);
    await expectRejection(response, 403, 'forbidden');
    // The handler never ran: the session stands and its cookie was left alone.
    expect(response.headers.getSetCookie()).toEqual([]);
    expect((await sessionRow(id)).revokedAt).toBeNull();
  });

  /** The notify path admits only an organization UUID: a non-UUID id or a trailing segment gets no exemption. */
  const notifyOrganizationId = '01900000-0000-7000-8000-000000000001';

  /** Each template module's `crossSiteRequests`, by module; an app tests its own modules' declarations itself. */
  const examined: Record<string, { proof: string; admits: string[]; rejects: string[] }[]> = {
    notifications: [
      {
        proof: "an email provider's one-click unsubscribe (RFC 8058) carries no Origin; the HMAC token in its URL identifies the user",
        admits: ['/notifications/unsubscribe'],
        rejects: ['/notifications:resubscribe'],
      },
    ],
    auth: [
      {
        proof: "an LTI platform's login initiation and launch are cross-site form posts; a one-use nonce and the frame's value hold them",
        admits: ['/auth/lti/login', '/auth/lti/launch'],
        rejects: ['/auth/lti/finish'],
      },
    ],
    bundles: [
      {
        proof: "Transloadit's notification carries no Origin; its signature with the account secret and the volume's token prove it",
        admits: [`/organizations/${notifyOrganizationId}/bundles:notify`],
        rejects: [
          `/organizations/${notifyOrganizationId}/bundles/b1:refresh`,
          '/organizations/o1/bundles:notify',
          `/organizations/${notifyOrganizationId}/bundles/~notify/x`,
        ],
      },
    ],
  };

  it("examines every cross-site request the template's modules declare: a new one is examined here before it ships", () => {
    const declared: Record<string, number> = {};
    onBackendModuleRegister((module) => {
      if (module.maintainer === 'cella' && module.crossSiteRequests?.length) declared[module.name] = module.crossSiteRequests.length;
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

  it.each(entries.flatMap(({ rejects }) => rejects))(
    'must not let a form posted from another site reach %s, which no module declares',
    async (path) => {
      const user = await createTestUser('csrf-undeclared@security-test.com');
      const { cookie } = await insertTestSession(user);

      await expectRejection(await formPost(path, cookie, 'https://evil.example'), 403, 'forbidden');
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
