// review status:unreviewed

import type { ConfigMode } from 'shared';
import { settleWithin } from '~/utils/wait-for';

type PageLocation = Pick<Location, 'origin' | 'hostname' | 'pathname' | 'search' | 'hash'>;

const loopbackHosts = ['localhost', '127.0.0.1', '[::1]'];

/** The page's URL on `frontendUrl` when a deployed build runs elsewhere: the CSP and the API refuse other origins. */
export const canonicalOriginUrl = (location: PageLocation, frontendUrl: string, mode: ConfigMode): string | null => {
  // Development, tunnel and test modes serve one build under several hosts on purpose.
  if (mode !== 'production' && mode !== 'staging') return null;
  // A loopback host is a local preview of the build, never a public alias.
  if (loopbackHosts.includes(location.hostname)) return null;

  const { origin } = new URL(frontendUrl);
  if (location.origin === origin) return null;

  return `${origin}${location.pathname}${location.search}${location.hash}`;
};

/** Replaces the location with `url` once `cleanup` settles, or after `timeoutMs` at the latest. */
export const leaveForCanonicalOrigin = async (url: string, timeoutMs = 2000): Promise<void> => {
  // A worker left on this host answers later visits from its precache; the server's redirect fails its updates.
  const cleanup = async () => {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    await Promise.all(names.map((name) => caches.delete(name)));
  };

  await settleWithin(timeoutMs, cleanup());
  window.location.replace(url);
};
