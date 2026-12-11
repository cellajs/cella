// review status:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { updateMe } from 'sdk';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { usersTable } from '#/modules/user/user-db';
import { defaultHeaders } from '../fixtures';
import { createTestSession, createTestUser, expectRefusal } from '../helpers';
import { createAppClient } from '../test-client';
import { clearSecurityTestData } from './helpers';

const cdn = appConfig.s3.publicCDNUrl;

const imageUrlsOf = async (userId: string) =>
  (await db.select({ thumbnailUrl: usersTable.thumbnailUrl, bannerUrl: usersTable.bannerUrl }).from(usersTable).where(eq(usersTable.id, userId)))[0];

/** Only the app's CDN may serve an avatar or banner: a user's own host would log each viewer, as a tracking pixel. */
describe('Profile image URLs', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  async function userWithSession() {
    const user = await createTestUser(`images-${nanoid(8)}@security-test.com`);
    const sessionCookie = await createTestSession(user);
    return { user, headers: { ...defaultHeaders, Cookie: sessionCookie } };
  }

  it('must not point an avatar or a banner at another host via a CDN-prefixed URL', async () => {
    const { user, headers } = await userWithSession();

    for (const body of [{ thumbnailUrl: `${cdn}@evil.example/pixel.png` }, { bannerUrl: `${cdn}.evil.example/banner.png` }]) {
      const { error, response } = await call(updateMe, { body, headers });
      await expectRefusal({ response, error }, 400, 'invalid_cdn_url', JSON.stringify(body));
    }
    expect(await imageUrlsOf(user.id)).toEqual({ thumbnailUrl: null, bannerUrl: null });
  });

  it('stores an avatar and banner on the CDN, trimmed (positive control)', async () => {
    const { user, headers } = await userWithSession();

    const { response } = await call(updateMe, { body: { thumbnailUrl: ` ${cdn}/avatars/a.png `, bannerUrl: `${cdn}/banners/b.png` }, headers });
    expect(response.status).toBe(200);
    expect(await imageUrlsOf(user.id)).toEqual({ thumbnailUrl: `${cdn}/avatars/a.png`, bannerUrl: `${cdn}/banners/b.png` });
  });
});
