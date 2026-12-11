// review status:unreviewed

import { appConfig } from 'shared';

/** One DNS label of letters, digits and inner hyphens. */
const ldhLabel = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '');
}

/**
 * Whether `endpoint` is a canonical https URL on the default port and on a host in `appConfig.pushServiceHosts`.
 * A canonical href with plain labels makes legacy `url.parse` and WHATWG `URL` agree on the host web-push connects to.
 */
export function isPushServiceEndpoint(endpoint: string): boolean {
  const url = URL.parse(endpoint);
  if (url?.protocol !== 'https:' || url.port !== '' || url.href !== endpoint) return false;
  const { hostname } = url;
  if (!hostname.split('.').every((label) => ldhLabel.test(label))) return false;
  return appConfig.pushServiceHosts.map(normalizeHost).some((host) => (host.startsWith('*.') ? hostname.endsWith(host.slice(1)) : hostname === host));
}
