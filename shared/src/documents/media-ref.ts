// review status:unreviewed

import { appConfig } from '../config-builder/app-config.ts';
import { isUuid } from '../utils/entity-id.ts';
import { isOriginIn } from '../utils/url-origin.ts';

/** What a media block's `url` may name; any other value, external URLs included, is `invalid` and renders nothing. */
export type MediaRef = { kind: 'attachment'; id: string } | { kind: 'orgKey'; key: string } | { kind: 'asset'; url: string } | { kind: 'invalid' };

/** The document a reference sits in. */
export interface MediaRefContext {
  /** Organization whose upload prefix an `orgKey` must lie under; without one, no key is valid. */
  organizationId?: string | null;
}

/** `.` and `..` segments, also percent-encoded: a URL resolving the key would climb out of the prefix. */
const isDotSegment = (segment: string) => ['.', '..'].includes(segment.toLowerCase().replaceAll('%2e', '.'));

/** Some resolvers split on a backslash or an encoded slash; a URL parser drops control characters (`.\t.` is `..`). */
const separatorLikePattern = /[\\\p{Cc}]|%2f|%5c/iu;

/** Whether `key` lies under the organization's prefix: the upload token signs the path `<organizationId>/<userId>`. */
export const isOrganizationKey = (key: string, organizationId: string): boolean => {
  const path = key.startsWith('/') ? key.slice(1) : key;
  if (!organizationId || !path.startsWith(`${organizationId}/`) || separatorLikePattern.test(path)) return false;
  return !path.split('/').some(isDotSegment);
};

/** An immutable SHA-256-named raster image at the CDN root or in an organization's `link-cards` folder. */
const assetPathPattern = /^\/(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/link-cards\/)?[0-9a-f]{64}\.(?:webp|png|jpe?g|gif)$/;

/** Canonical form only (origin plus path): the string checked is the URL a browser requests. */
const isAssetUrl = (ref: string): boolean => {
  const origin = appConfig.mediaAssetOrigin;
  if (!origin || !isOriginIn(ref, [origin])) return false;
  const url = new URL(ref);
  return ref === `${url.origin}${url.pathname}` && assetPathPattern.test(url.pathname);
};

/** The origins the app keeps media on: its storage's public and private addresses and the asset origin. */
export const mediaStorageOrigins = () =>
  [appConfig.s3.publicCDNUrl, appConfig.s3.privateCDNUrl, appConfig.mediaAssetOrigin].filter((origin): origin is string => !!origin);

/** Classifies a media block reference for the document described by `ctx`. */
export const parseMediaRef = (ref: string, ctx: MediaRefContext): MediaRef => {
  if (isUuid(ref)) return { kind: 'attachment', id: ref };
  if (ctx.organizationId && isOrganizationKey(ref, ctx.organizationId)) return { kind: 'orgKey', key: ref };
  if (isAssetUrl(ref)) return { kind: 'asset', url: ref };
  return { kind: 'invalid' };
};
