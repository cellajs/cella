// review:reviewed by:flipvanhaaren (2026-12-27, 2143afd6)

import { appConfig } from './config-builder/app-config.ts';
import { isOriginIn } from './utils/url-origin.ts';

/** True when the URL points into the public or private CDN. */
export function isCDNUrl(url?: string) {
  if (!url) return false;
  return [appConfig.s3.publicCDNUrl, appConfig.s3.privateCDNUrl].some((base) => isUnderBase(url, base));
}

function isUnderBase(url: string, base: string) {
  if (!isOriginIn(url, [base])) return false;
  const basePath = new URL(base).pathname.replace(/\/$/, '');
  return basePath === '' || new URL(url).pathname.startsWith(`${basePath}/`);
}
