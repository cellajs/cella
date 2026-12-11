// review status:unreviewed

import { servicePaths } from 'shared';

/** Strips the `/yjs` prefix the load balancer keeps on the app origin; the query string survives. */
export function stripYjsPrefix(url: string): string {
  if (url === servicePaths.yjs) return '/';
  return url.startsWith(`${servicePaths.yjs}/`) ? url.slice(servicePaths.yjs.length) : url;
}
