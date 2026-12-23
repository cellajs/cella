// review:unreviewed

import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from '@hono/zod-openapi';
import { appConfig, type UploadTemplateId } from 'shared';
import { transloaditService, uploadTemplates } from 'shared/transloadit-config';
import { uploadStorage } from 'shared/upload-visibility';
import { nanoid } from 'shared/utils/nanoid';
import { parseJson } from 'shared/utils/parse-json';
import { env } from '#/env';
import { guardedFetch, readCapped, requirePublicHost } from '#/lib/guarded-fetch';
import { safeEqual } from '#/utils/safe-equal';

/** The same signed params create another assembly until they expire; the uploader needs them only minutes. */
const signedParamsLifetimeMs = 15 * 60 * 1000;

/** Request-body overhead Transloadit counts against `max_size`, on top of the files themselves. */
const uploadOverheadBytes = 1024 * 1024;

const assembliesEndpoint = `${transloaditService}/assemblies`;

/** A moment in Transloadit's `expires` format, `YYYY/MM/DD HH:mm:ss+00:00`. */
const transloaditExpiry = (ms: number) =>
  new Date(ms)
    .toISOString()
    .replace(/-/g, '/')
    .replace(/T/, ' ')
    .replace(/\.\d+Z$/, '+00:00');

const hmacHex = (algorithm: 'sha1' | 'sha384', secret: string, text: string) =>
  crypto.createHmac(algorithm, secret).update(text, 'utf8').digest('hex');

// Transloadit request signing requires HMAC-SHA384; this is message authentication, not password storage
const signParams = (paramsText: string, secret: string) => `sha384:${hmacHex('sha384', secret, paramsText)}`;

const transloaditKeys = () => {
  const { TRANSLOADIT_KEY: key, TRANSLOADIT_SECRET: secret } = env;
  return key && secret ? { key, secret } : null;
};

/** Whether the backend holds Transloadit keys. */
export const isTransloaditConfigured = (): boolean => transloaditKeys() !== null;

/**
 * Signed assembly params for one upload, capped in file count and total size regardless of the client's restrictions.
 * @returns The params and their signature, or null when Transloadit is not configured.
 */
export const signedUploadParams = (templateId: UploadTemplateId, sub: string, maxFiles = appConfig.uploads.maxFilesPerUpload) => {
  const keys = transloaditKeys();
  if (!keys) return null;

  const expires = transloaditExpiry(Date.now() + signedParamsLifetimeMs);
  const template = uploadTemplates[templateId];
  const { publicBucket, bucketName } = uploadStorage(templateId);
  const { maxFileBytes, maxFilesPerUpload } = appConfig.uploads;
  const files = Math.min(maxFiles, maxFilesPerUpload);
  const maxBytes = files * maxFileBytes + uploadOverheadBytes;

  const params = {
    auth: { key: keys.key, expires, max_size: maxBytes, max_number_of_files: files },
    // Keeps each signature distinct; it does not make the params single-use.
    nonce: nanoid(16),
    steps: {
      ':original': { robot: '/upload/handle' },
      ...template.steps,
      exported: {
        use: template.use,
        robot: '/s3/store',
        credentials: bucketName,
        host: appConfig.s3.host,
        no_vhost: true,
        url_prefix: '',
        acl: publicBucket ? 'public-read' : 'private',
        path: `/${sub}/\${file.id}.\${file.url_name}`,
      },
    },
  };

  return { params, signature: signParams(JSON.stringify(params), keys.secret) };
};

/** One file a bundle volume's packer fetches: a signed link, and the path the file takes inside the zip. */
interface BundleImport {
  url: string;
  path: string;
}

/** What a bundle volume's Assembly packs, and where it stores and reports. */
export interface BundleAssemblyInput {
  imports: BundleImport[];
  /** Text entries the browser uploads into the Assembly by tus; the Assembly waits for this many. */
  textCount: number;
  /** The text entries' UTF-8 bytes, counted against `max_size`. */
  textBytes: number;
  notifyUrl: string;
  storeKey: string;
  archiveName: string;
}

/** Under Transloadit's 1 MiB params limit: an Assembly near that size ran slow and unreliably. */
const bundleParamsMaxBytes = 950_000;

/** The webhook body keeps the Assembly's outcome and its ignored errors, and leaves out every file and signed link. */
const notificationPayload = ['without_uploads', 'without_results', 'without_params', 'without_upload_meta_data', 'without_result_meta_data'];

/** Import step name for the file at `index`, referenced by `ignored_errors` for missing files. */
const importStepName = (index: number) => `f${String(index + 1).padStart(4, '0')}`;

const importStepPattern = /^f\d{4,}$/;

/** Params of a bundle volume's Assembly; imported files count against `max_number_of_files` only, never `max_size`. */
const bundleAssemblyParams = (input: BundleAssemblyInput, auth: { key: string; expires: string; nonce: string }) => {
  const imports = Object.fromEntries(
    input.imports.map(({ url, path }, index) => [
      importStepName(index),
      {
        robot: '/http/import',
        url,
        user_meta: { path },
        // These keep a file with unreadable metadata from failing the Assembly or dropping out uncounted.
        output_meta: false,
        ignore_errors: ['meta', 'import'],
        import_on_errors: ['meta'],
      },
    ]),
  );
  const params = {
    auth: { key: auth.key, expires: auth.expires, max_size: 0, max_number_of_files: input.imports.length + input.textCount },
    nonce: auth.nonce,
    notify_url: input.notifyUrl,
    notification_payload: notificationPayload,
    steps: {
      ':original': { robot: '/upload/handle' },
      ...imports,
      zip: {
        robot: '/file/compress',
        use: { steps: [':original', ...Object.keys(imports)], bundle_steps: true },
        format: 'zip',
        archive_name: input.archiveName,
        // Fastest compression level (0 is rejected).
        compression_level: -1,
        // biome-ignore lint/suspicious/noTemplateCurlyInString: Transloadit's own variable, which it fills per file
        path: '${file.user_meta.path}',
      },
      exported: {
        robot: '/s3/store',
        use: 'zip',
        credentials: appConfig.s3.privateBucketName,
        host: appConfig.s3.host,
        no_vhost: true,
        url_prefix: '',
        acl: 'private',
        path: `/${input.storeKey}`,
      },
    },
  };
  params.auth.max_size = input.textBytes + Buffer.byteLength(JSON.stringify(params)) + uploadOverheadBytes;
  return params;
};

/** The fields of an Assembly status this client reads: the rest, signed links included, is never kept. */
const assemblyStatusSchema = z.object({
  ok: z.string().optional(),
  error: z.string().optional(),
  assembly_id: z.string().optional(),
  assembly_ssl_url: z.string().optional(),
  tus_url: z.string().optional(),
  ignored_error_count: z.number().optional(),
  ignored_errors: z.array(z.object({ step: z.string().optional() })).optional(),
  /** Each step's files by their metadata only: the files' own links stay out. */
  results: z
    .record(
      z.string(),
      z.array(z.object({ meta: z.object({ width: z.number().optional(), height: z.number().optional(), hash: z.string().optional() }).optional() })),
    )
    .optional(),
});

export type AssemblyStatus = z.infer<typeof assemblyStatusSchema>;

/** The status in an Assembly's JSON text; undefined for text that is no status. */
export const parseAssemblyStatus = (text: string): AssemblyStatus | undefined => assemblyStatusSchema.safeParse(parseJson(text)).data;

/** Thrown when an Assembly is rejected or unreachable; `code` is Transloadit's or the transport's error code, never params. */
export class TransloaditError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Transloadit refused or did not answer: ${code}`);
    this.name = 'TransloaditError';
    this.code = code;
  }
}

/** A status JSON holds the full params, about 2 KB per file: 4 MiB covers the largest volume twice. */
const statusMaxBytes = 4 * 1024 * 1024;

/** A created Assembly: what the server keeps to follow it, and what the browser needs to upload into it. */
export interface CreatedAssembly {
  assemblyId: string;
  statusUrl: string;
  tusUrl: string;
}

/**
 * Creates a bundle volume's Assembly with signed params that never leave the server.
 * @throws TransloaditError when Transloadit is unconfigured, rejects the Assembly, or does not respond.
 * @throws RangeError when the params pass `bundleParamsMaxBytes`.
 */
export async function createBundleAssembly(input: BundleAssemblyInput): Promise<CreatedAssembly> {
  const keys = transloaditKeys();
  if (!keys) throw new TransloaditError('not_configured');

  const expires = transloaditExpiry(Date.now() + signedParamsLifetimeMs);
  const paramsText = JSON.stringify(bundleAssemblyParams(input, { key: keys.key, expires, nonce: nanoid(16) }));
  if (Buffer.byteLength(paramsText) > bundleParamsMaxBytes) throw new RangeError('The params of this volume are too large for one Assembly');

  const {
    assembly_id: assemblyId,
    assembly_ssl_url: statusUrl,
    tus_url: tusUrl,
  } = await postAssembly(paramsText, keys.secret, {
    num_expected_upload_files: String(input.textCount),
  });
  if (!assemblyId || !statusUrl || !tusUrl) throw new TransloaditError('incomplete_status');
  return { assemblyId, statusUrl, tusUrl };
}

/**
 * Creates an Assembly from signed params.
 * @throws TransloaditError when Transloadit rejects the Assembly or does not respond.
 */
const postAssembly = async (paramsText: string, secret: string, fields: Record<string, string> = {}): Promise<AssemblyStatus> => {
  const form = new FormData();
  form.set('params', paramsText);
  form.set('signature', signParams(paramsText, secret));
  for (const [name, value] of Object.entries(fields)) form.set(name, value);

  let response: Response;
  let text: string;
  try {
    response = await fetch(assembliesEndpoint, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    text = (await readCapped(response, statusMaxBytes)).toString('utf8');
  } catch {
    throw new TransloaditError('unreachable');
  }
  const status = parseAssemblyStatus(text);
  if (!status) throw new TransloaditError(`http_${response.status}`);
  if (status.error || !response.ok) throw new TransloaditError(status.error ?? `http_${response.status}`);
  return status;
};

const isAssemblyUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, username, password } = new URL(url);
  return protocol === 'https:' && !username && !password && (hostname === 'transloadit.com' || hostname.endsWith('.transloadit.com'));
};

/**
 * Reads an Assembly's status from its URL, which needs no key.
 * @throws TransloaditError for a URL outside transloadit.com, an oversized response, or invalid status JSON.
 */
export async function readAssemblyStatus(statusUrl: string): Promise<AssemblyStatus> {
  if (!isAssemblyUrl(statusUrl)) throw new TransloaditError('status_url_refused');
  const response = await guardedFetch(statusUrl, { maxBytes: statusMaxBytes, timeoutMs: 20_000 }).catch(() => {
    throw new TransloaditError('unreachable');
  });
  const status = parseAssemblyStatus(response.text);
  if (!status) throw new TransloaditError(`http_${response.status}`);
  return status;
}

/** Cancels a running Assembly, best effort; the stored URL must pass the host check, and no redirect is followed. */
export async function cancelAssembly(statusUrl: string): Promise<boolean> {
  if (!isAssemblyUrl(statusUrl)) return false;
  try {
    const response = await guardedFetch(statusUrl, { method: 'DELETE', maxBytes: statusMaxBytes, timeoutMs: 10_000 });
    return response.status < 300;
  } catch {
    return false;
  }
}

/**
 * Whether a callback's `signature` is Transloadit's HMAC over the exact `transloadit` field text.
 * @returns False when Transloadit is not configured.
 */
export function verifyCallbackSignature(transloadit: string, signature: string): boolean {
  const keys = transloaditKeys();
  if (!keys) return false;
  const [algorithm, hex] = signature.startsWith('sha384:')
    ? (['sha384', signature.slice(7)] as const)
    : (['sha1', signature.startsWith('sha1:') ? signature.slice(5) : signature] as const);
  return safeEqual(hex.toLowerCase(), hmacHex(algorithm, keys.secret, transloadit));
}

/** An Assembly's state, in a bundle volume's terms. */
export type AssemblyOutcome =
  { kind: 'running' } | { kind: 'completed'; filesMissing: number } | { kind: 'failed'; failure: 'packing_failed' | 'upload_aborted' | 'canceled' };

/** A bundle volume's outcome from an Assembly status; `filesMissing` counts import steps with an ignored error. */
export function assemblyOutcome(status: AssemblyStatus): AssemblyOutcome {
  if (status.error) return { kind: 'failed', failure: 'packing_failed' };
  if (status.ok === 'REQUEST_ABORTED') return { kind: 'failed', failure: 'upload_aborted' };
  if (status.ok === 'ASSEMBLY_CANCELED') return { kind: 'failed', failure: 'canceled' };
  if (status.ok !== 'ASSEMBLY_COMPLETED') return { kind: 'running' };
  const steps = status.ignored_errors?.flatMap(({ step }) => (step && importStepPattern.test(step) ? [step] : []));
  return { kind: 'completed', filesMissing: steps ? new Set(steps).size : (status.ignored_error_count ?? 0) };
}

const linkImageKinds = ['image', 'icon'] as const;

/** The pictures a link card shows: the page's preview and its site's icon. */
export type LinkImageKind = (typeof linkImageKinds)[number];

/** An image copied into the public bucket as WebP, named by the SHA-256 of the copy. */
export interface LinkImageCopy {
  url: string;
  width: number;
  height: number;
}

interface LinkImageImport {
  kind: LinkImageKind;
  url: string;
}

/** Longest side of each copy in pixels: a card shows its picture at most 640 wide and its icon at 10. */
const linkImageSides: Record<LinkImageKind, number> = { image: 1200, icon: 64 };

/** Most bytes an import downloads; a photo straight off a camera often passes it. */
const linkImageMaxBytes = 8 * 1024 * 1024;

const sha256Pattern = /^[0-9a-f]{64}$/;

const assemblyPollMs = 500;

/** Per image: import, re-encode as stripped WebP within its side (a file no image robot reads yields nothing), hash, store. */
const linkImageParams = (images: LinkImageImport[], organizationId: string, auth: { key: string; expires: string }) => {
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
};

/** Follows an Assembly until it ends; `signal` ends the wait. */
const awaitAssembly = async (statusUrl: string, signal: AbortSignal): Promise<AssemblyStatus> => {
  for (;;) {
    const status = await readAssemblyStatus(statusUrl);
    if (status.error || (status.ok !== 'ASSEMBLY_UPLOADING' && status.ok !== 'ASSEMBLY_EXECUTING')) return status;
    await delay(assemblyPollMs, undefined, { signal });
  }
};

/**
 * Copies a page's preview picture and icon into the organization's `link-cards` folder through Transloadit, which
 * downloads and re-encodes them: the API never reads their bytes, and no metadata or other payload survives.
 * @param urls The images to copy; a URL that is no public HTTPS address is dropped before Transloadit sees it.
 * @returns Each kind copied; a kind is missing when its import failed, its file was no image, or `signal` ended the wait.
 * @throws TransloaditError when Transloadit is unconfigured, rejects the Assembly, or does not respond.
 */
export async function copyLinkImages(
  urls: Record<LinkImageKind, string | null>,
  organizationId: string,
  signal: AbortSignal,
): Promise<Partial<Record<LinkImageKind, LinkImageCopy>>> {
  const keys = transloaditKeys();
  if (!keys) throw new TransloaditError('not_configured');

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
  if (!images.length) return {};

  const expires = transloaditExpiry(Date.now() + signedParamsLifetimeMs);
  const paramsText = JSON.stringify(linkImageParams(images, organizationId, { key: keys.key, expires }));
  const { assembly_ssl_url: statusUrl } = await postAssembly(paramsText, keys.secret);
  if (!statusUrl) throw new TransloaditError('incomplete_status');

  const status = await awaitAssembly(statusUrl, signal).catch(() => null);
  if (status?.ok !== 'ASSEMBLY_COMPLETED') return {};
  const copies: Partial<Record<LinkImageKind, LinkImageCopy>> = {};
  for (const { kind } of images) {
    // The hash step reports the copy; a completed Assembly stored it, since the store step ignores no error.
    const { hash = '', width = 0, height = 0 } = status.results?.[`${kind}_hash`]?.[0]?.meta ?? {};
    if (!sha256Pattern.test(hash) || width <= 0 || height <= 0) continue;
    copies[kind] = { url: `${appConfig.mediaAssetOrigin}/${organizationId}/link-cards/${hash}.webp`, width, height };
  }
  return copies;
}
