// review:flipvanhaaren status:reviewed (2026-12-13, 9ed63c6b)

import { authCookieName, sealAuthCookie } from '#/modules/auth/core/general/helpers/cookie';
import { sessionToken, totalUsers } from './seeds/ids';

const cookies = new Map<number, string>();

/** A `cookie` header for bench user `userIndex`, sealed from its seeded session token: no sign-in is measured. */
export function benchCookie(userIndex: number): string {
  let cookie = cookies.get(userIndex);
  if (!cookie) {
    const value = sealAuthCookie('session', sessionToken(userIndex), 24 * 60 * 60);
    cookie = `${authCookieName('session')}=${encodeURIComponent(value)}`;
    cookies.set(userIndex, cookie);
  }
  return cookie;
}

/** The bench user a VU signs in as: VUs take the seeded users in turn. */
export function benchUser(vuIndex: number): { userIndex: number; cookie: string } {
  const userIndex = vuIndex % totalUsers;
  return { userIndex, cookie: benchCookie(userIndex) };
}
