// review:reviewed by:flipvanhaaren (2026-12-27, 12bd64a9)

import { appConfig } from './config-builder/app-config.ts';

type BuiltConfig = typeof appConfig;

/**
 * Who may frame a document under `/embed/`: the LTI platforms in `ltiFrameAncestors`, or nobody when the list is empty.
 * @throws when an entry is no bare origin: a path or a `;` would change the policy.
 */
export function embedFrameAncestors(config: BuiltConfig): string {
  for (const entry of config.ltiFrameAncestors) {
    if (URL.parse(entry)?.origin !== entry) throw new Error(`frontend-csp: ltiFrameAncestors entry '${entry}' is not an origin`);
  }
  return config.ltiFrameAncestors.join(' ') || "'none'";
}

/** The frontend's Content-Security-Policy for a config; a document under `/embed/` passes `embedFrameAncestors`. */
export function frontendCsp(config: BuiltConfig, frameAncestors = "'self'"): string {
  const isEnabled = (slug: 'yjs' | 'mcp'): boolean => config.services[slug].enabled !== false;
  const servicePublicUrl = (slug: 'backend' | 'yjs' | 'mcp'): string => {
    const url = config.services[slug].publicUrl;
    if (!url) throw new Error(`frontend-csp: service '${slug}' has no publicUrl in appConfig.services`);
    return url;
  };

  const appOrigin = new URL(config.frontendUrl).origin;
  const originUnlessSelf = (url: string): string => {
    // 'self' also covers WebSocket URLs on the app origin.
    const origin = new URL(url.replace(/^ws/, 'http')).origin;
    return origin === appOrigin ? '' : new URL(url).origin;
  };

  const cspOrigins = {
    api: originUnlessSelf(servicePublicUrl('backend')),
    yjs: isEnabled('yjs') ? originUnlessSelf(servicePublicUrl('yjs')).replace(/^http/, 'ws') : '',
    mcp: isEnabled('mcp') ? originUnlessSelf(servicePublicUrl('mcp')) : '',
    s3Host: config.s3.host ? `https://${config.s3.host}` : '',
    s3Buckets: config.s3.host ? `https://*.${config.s3.host}` : '',
    s3Public: config.s3.publicCDNUrl,
    s3Private: config.s3.privateCDNUrl,
    // The browser posts its error and session reports to the DSN's origin.
    monitoring: config.monitoring?.dsn ? originUnlessSelf(config.monitoring.dsn) : '',
    // The contact map fetches its style, tiles, fonts and icons from each style URL's origin.
    maps: [
      ...new Set(
        Object.values(config.mapStyleUrls ?? {})
          .filter(Boolean)
          .map((url) => new URL(url).origin),
      ),
    ].join(' '),
    chatSupport: config.has.chatSupport ? '*.gleap.io' : '',
    chatSocket: config.has.chatSupport ? 'wss://ws.gleap.io' : '',
    uploadService: config.has.uploads ? 'https://*.transloadit.com wss://*.transloadit.com https://transloaditstatus.com' : '',
  };

  const connectSrc = [
    `connect-src 'self' blob:`,
    cspOrigins.api,
    cspOrigins.yjs,
    cspOrigins.mcp,
    cspOrigins.s3Host,
    cspOrigins.s3Buckets,
    cspOrigins.s3Public,
    cspOrigins.s3Private,
    cspOrigins.maps,
    cspOrigins.monitoring,
    cspOrigins.uploadService,
    cspOrigins.chatSupport,
    cspOrigins.chatSocket,
  ]
    .filter(Boolean)
    .join(' ');

  // No `https:`: every image the app shows is its own file, a bucket object, a map asset or the chat widget's.
  const imgSrc = [
    `img-src 'self' blob: data:`,
    cspOrigins.s3Buckets,
    cspOrigins.s3Public,
    cspOrigins.s3Private,
    cspOrigins.maps,
    cspOrigins.chatSupport,
  ]
    .filter(Boolean)
    .join(' ');

  return [
    `default-src 'self'`,
    `script-src 'self' ${cspOrigins.chatSupport}`,
    `worker-src 'self' blob:`,
    `style-src 'self' 'unsafe-inline'`,
    connectSrc,
    imgSrc,
    `media-src 'self' blob: data: ${cspOrigins.chatSupport} ${cspOrigins.s3Buckets} ${cspOrigins.s3Public} ${cspOrigins.s3Private}`,
    // Any HTTPS origin: the LTI tools a tenant installs, and the video players link cards name on their own sites.
    `frame-src 'self' ${cspOrigins.chatSupport}${config.has.ltiPlatform || config.has.linkCards ? ' https:' : ''}`,
    `font-src 'self' data:`,
    `frame-ancestors ${frameAncestors}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
  ]
    .map((directive) => directive.trim())
    .join('; ')
    .replace(/\s+/g, ' ');
}

/** The app's pages may use the camera and microphone (the uploader); none asks for a location. */
export const frontendPermissionsPolicy = 'camera=(self), microphone=(self), geolocation=()';

/** The proxy's header values for this `APP_MODE`; the infra engine reads them through `cella/infra/description.yml`. */
export const frontendHeaders = {
  csp: frontendCsp(appConfig),
  embedCsp: frontendCsp(appConfig, embedFrameAncestors(appConfig)),
  permissionsPolicy: frontendPermissionsPolicy,
};
