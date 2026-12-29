// review:unreviewed

import { setTimeout as delay } from 'node:timers/promises';
import { appConfig } from 'shared';
import { nanoid } from 'shared/utils/nanoid';
import { requirePublicHost } from '#/lib/guarded-fetch';
import { type AssemblyStatus, fetchAssemblyStatus, postAssembly, signedParamsExpiry, TransloaditError, transloaditKeys } from '#/lib/transloadit';

const linkImageKinds = ['image', 'icon'] as const;

/** The pictures a link card shows: the page's preview and its site's icon. */
export type LinkImageKind = (typeof linkImageKinds)[number];

/** Longest side of each copy in pixels: a card shows its picture at most 640 wide and its icon at 10. */
const linkImageSides: Record<LinkImageKind, number> = { image: 1200, icon: 64 };

/** Most bytes an import downloads; a photo straight off a camera often passes it. */
const linkImageMaxBytes = 8 * 1024 * 1024;

const sha256Pattern = /^[0-9a-f]{64}$/;

const assemblyPollMs = 500;

/**
 * Copies a page's preview picture and icon into the organization's `link-cards` folder through Transloadit, which
 * downloads and re-encodes them: the API never reads their bytes, and no metadata or other payload survives.
 * @param urls The images to copy; a URL that is no public HTTPS address is dropped before Transloadit sees it.
 * @returns The asset URL of each copy, named by its SHA-256; null without Transloadit keys, when an import failed, its file was no image, or `signal` ended the wait.
 * @throws TransloaditError when Transloadit rejects the Assembly or does not respond.
 */
export async function copyLinkImages(
  urls: Record<LinkImageKind, string | null>,
  organizationId: string,
  signal: AbortSignal,
): Promise<Record<LinkImageKind, string | null>> {
  const copies: Record<LinkImageKind, string | null> = { image: null, icon: null };
  const keys = transloaditKeys();
  if (!keys) return copies;

  const wanted = linkImageKinds.flatMap((kind) => {
    const url = urls[kind];
    return url ? [{ kind, url }] : [];
  });
  const vetted = await Promise.all(
    wanted.map((image) =>
      requirePublicHost(image.url).then(
        () => image,
        () => null,
      ),
    ),
  );
  const images = vetted.filter((image) => image !== null);
  if (!images.length) return copies;

  const expires = signedParamsExpiry();
  const paramsText = JSON.stringify(linkImageParams(images, organizationId, { key: keys.key, expires }));
  const { assembly_ssl_url: statusUrl } = await postAssembly(paramsText, keys.secret);
  if (!statusUrl) throw new TransloaditError('incomplete_status');

  const status = await awaitAssembly(statusUrl, signal).catch(() => null);
  if (status?.ok !== 'ASSEMBLY_COMPLETED') return copies;
  for (const { kind } of images) {
    // The hash step reports the copy; a completed Assembly stored it, since the store step ignores no error.
    const hash = status.results?.[`${kind}_hash`]?.[0]?.meta?.hash ?? '';
    if (sha256Pattern.test(hash)) copies[kind] = `${appConfig.mediaAssetOrigin}/${organizationId}/link-cards/${hash}.webp`;
  }
  return copies;
}

interface LinkImageImport {
  kind: LinkImageKind;
  url: string;
}

/** Per image: import, re-encode as stripped WebP within its side (a file no image robot reads yields nothing), hash, store. */
function linkImageParams(images: LinkImageImport[], organizationId: string, auth: { key: string; expires: string }) {
  const steps = Object.fromEntries(
    images.flatMap(({ kind, url }) => [
      [`${kind}_import`, { robot: '/http/import', url, max_file_size: linkImageMaxBytes, ignore_errors: ['meta', 'import'] }],
      [
        `${kind}_webp`,
        {
          use: `${kind}_import`,
          robot: '/image/resize',
          format: 'webp',
          strip: true,
          width: linkImageSides[kind],
          height: linkImageSides[kind],
          resize_strategy: 'fit',
          zoom: false,
        },
      ],
      [`${kind}_hash`, { use: `${kind}_webp`, robot: '/file/hash', algorithm: 'sha256', result: true }],
      [
        kind,
        {
          use: `${kind}_hash`,
          robot: '/s3/store',
          credentials: appConfig.s3.publicBucketName,
          host: appConfig.s3.host,
          no_vhost: true,
          url_prefix: '',
          acl: 'public-read',
          headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
          // `file.meta.hash` is Transloadit's own variable, which it fills per file
          path: `/${organizationId}/link-cards/\${file.meta.hash}.webp`,
        },
      ],
    ]),
  );
  return { auth: { ...auth, max_number_of_files: images.length }, nonce: nanoid(16), steps };
}

/** Follows an Assembly until it ends; `signal` ends the wait. */
async function awaitAssembly(statusUrl: string, signal: AbortSignal): Promise<AssemblyStatus> {
  for (;;) {
    const status = await fetchAssemblyStatus(statusUrl);
    if (status.error || (status.ok !== 'ASSEMBLY_UPLOADING' && status.ok !== 'ASSEMBLY_EXECUTING')) return status;
    await delay(assemblyPollMs, undefined, { signal });
  }
}
