import crypto from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { appConfig, type UploadTemplateId } from 'shared';
import { uploadTemplates } from 'shared/transloadit-config';
import { nanoid } from 'shared/utils/nanoid';
import { maxFilesPerUpload, uploadStorage } from 'shared/utils/upload-visibility';
import { env } from '#/env';
import { guardedFetch, parseJson, readCapped } from '#/lib/guarded-fetch';

/**
 * Transloadit creates an assembly again from the same signed params until they expire, so the expiry bounds their
 * reuse. The uploader asks a token per assembly, which needs only minutes.
 */
const signedParamsLifetimeMs = 15 * 60 * 1000;

/** Request-body overhead Transloadit counts against `max_size`, on top of the files themselves. */
const uploadOverheadBytes = 1024 * 1024;

const assembliesEndpoint = 'https://api2.transloadit.com/assemblies';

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

const credentials = () => {
  const { TRANSLOADIT_KEY: key, TRANSLOADIT_SECRET: secret } = env;
  return key && secret ? { key, secret } : null;
};

/** Whether the backend holds Transloadit keys: without them it can neither sign an upload nor pack a bundle. */
export const isTransloaditConfigured = (): boolean => credentials() !== null;

/**
 * Signed assembly params for one upload; where the files are stored follows the template's own visibility. The file
 * count (`maxFiles`, at most `maxFilesPerUpload`) and total size cap what one assembly may carry, whatever the client's
 * own restrictions say.
 * @returns The params and their signature, or null when Transloadit is not configured.
 */
export const signedUploadParams = (templateId: UploadTemplateId, sub: string, maxFiles = maxFilesPerUpload) => {
  const keys = credentials();
  if (!keys) return null;

  const expires = transloaditExpiry(Date.now() + signedParamsLifetimeMs);
  const template = uploadTemplates[templateId];
  const { publicBucket, bucketName } = uploadStorage(templateId);
  const files = Math.min(maxFiles, maxFilesPerUpload);
  const maxSize = files * appConfig.uppy.defaultRestrictions.maxFileSize + uploadOverheadBytes;

  const params = {
    auth: { key: keys.key, expires, max_size: maxSize, max_number_of_files: files },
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
export interface BundleImport {
  url: string;
  path: string;
}

/** What a bundle volume's Assembly packs, and where it stores and reports. */
export interface BundleAssemblyInput {
  imports: BundleImport[];
  /** Text entries the browser uploads into the Assembly by tus: it waits for this many. */
  textCount: number;
  /** Their UTF-8 bytes, which count against `max_size`. */
  textBytes: number;
  notifyUrl: string;
  /** The zip's object key in the private bucket. */
  storeKey: string;
  archiveName: string;
}

/**
 * Params over this many bytes are refused: Transloadit takes at most 1 MiB, and an Assembly near that many import steps
 * ran slow and unreliably.
 */
const bundleParamsMaxBytes = 950_000;

/** The webhook body keeps the Assembly's outcome and its ignored errors, and leaves out every file and signed link. */
const notificationPayload = ['without_uploads', 'without_results', 'without_params', 'without_upload_meta_data', 'without_result_meta_data'];

/** The step that imports the file at `index`: an `ignored_errors` entry names a missing file by it. */
export const importStepName = (index: number) => `f${String(index + 1).padStart(4, '0')}`;

const importStepPattern = /^f\d{4,}$/;

/**
 * The params of one bundle volume's Assembly: an import step per file that keeps its path as `user_meta` and skips a
 * file that is gone or unreadable without failing the rest, a zip of the imports and the uploaded text entries at their
 * paths, and a private store at `storeKey`. Every import counts against `max_number_of_files`; only the text and the
 * request count against `max_size`.
 */
const bundleAssemblyParams = (input: BundleAssemblyInput, auth: { key: string; expires: string; nonce: string }) => {
  const imports = Object.fromEntries(
    input.imports.map(({ url, path }, index) => [
      importStepName(index),
      {
        robot: '/http/import',
        url,
        user_meta: { path },
        // A file whose metadata cannot be read fails the whole Assembly without this, and drops out uncounted with `ignore_errors` alone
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
        // The fastest level: 0 is refused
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
});

export type AssemblyStatus = z.infer<typeof assemblyStatusSchema>;

/**
 * The fields of an Assembly status this client reads, from parsed JSON such as a notification's `transloadit` field.
 * @throws When the value is no status.
 */
export const parseAssemblyStatus = (value: unknown): AssemblyStatus => assemblyStatusSchema.parse(value);

/** An Assembly that was refused or could not be reached; `code` is Transloadit's error code or the transport's, never params. */
export class TransloaditError extends Error {
  constructor(readonly code: string) {
    super(`Transloadit refused or did not answer: ${code}`);
    this.name = 'TransloaditError';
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
 * Creates a bundle volume's Assembly with signed params that never leave the server. It waits for `textCount` tus
 * uploads, then runs.
 * @returns The Assembly, or null when Transloadit is not configured.
 * @throws TransloaditError when Transloadit refuses the Assembly or does not answer.
 * @throws RangeError when the params pass `bundleParamsMaxBytes`.
 */
export async function createBundleAssembly(input: BundleAssemblyInput): Promise<CreatedAssembly | null> {
  const keys = credentials();
  if (!keys) return null;

  const expires = transloaditExpiry(Date.now() + signedParamsLifetimeMs);
  const paramsText = JSON.stringify(bundleAssemblyParams(input, { key: keys.key, expires, nonce: nanoid(16) }));
  if (Buffer.byteLength(paramsText) > bundleParamsMaxBytes) throw new RangeError('The params of this volume are too large for one Assembly');

  const form = new FormData();
  form.set('params', paramsText);
  form.set('signature', signParams(paramsText, keys.secret));
  form.set('num_expected_upload_files', String(input.textCount));

  let response: Response;
  let body: unknown = null;
  try {
    response = await fetch(assembliesEndpoint, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) });
    body = JSON.parse((await readCapped(response, statusMaxBytes)).toString('utf8'));
  } catch {
    throw new TransloaditError('unreachable');
  }
  const parsed = assemblyStatusSchema.safeParse(body);
  if (!parsed.success) throw new TransloaditError(`http_${response.status}`);
  const { error, assembly_id: assemblyId, assembly_ssl_url: statusUrl, tus_url: tusUrl } = parsed.data;
  if (error || !response.ok || !assemblyId || !statusUrl || !tusUrl) throw new TransloaditError(error ?? `http_${response.status}`);
  return { assemblyId, statusUrl, tusUrl };
}

/** Whether `url` is an Assembly URL this client may call: https, on a host under transloadit.com. */
const isAssemblyUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, username, password } = new URL(url);
  return protocol === 'https:' && !username && !password && (hostname === 'transloadit.com' || hostname.endsWith('.transloadit.com'));
};

/**
 * Reads an Assembly's status from its URL, which needs no key.
 * @throws TransloaditError for a URL outside transloadit.com, an answer past the size cap or one that is no status.
 */
export async function readAssemblyStatus(statusUrl: string): Promise<AssemblyStatus> {
  if (!isAssemblyUrl(statusUrl)) throw new TransloaditError('status_url_refused');
  const response = await guardedFetch(statusUrl, { maxBytes: statusMaxBytes, timeoutMs: 20_000 }).catch(() => {
    throw new TransloaditError('unreachable');
  });
  const parsed = assemblyStatusSchema.safeParse(parseJson(response.text));
  if (!parsed.success) throw new TransloaditError(`http_${response.status}`);
  return parsed.data;
}

/**
 * Cancels an Assembly that still runs, best effort: anyone holding its URL may, and a finished one answers an error.
 * The URL comes from the database: it is held to the status read's host check and follows no redirect.
 */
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
 * Whether a notification's `signature` is Transloadit's over the exact `transloadit` field: a bare or `sha1:` HMAC-SHA1
 * hex, or a `sha384:` HMAC-SHA384 hex, with the account secret, compared in constant time.
 * @returns False when Transloadit is not configured.
 */
export function verifyNotificationSignature(transloadit: string, signature: string): boolean {
  const keys = credentials();
  if (!keys) return false;
  const [algorithm, hex] = signature.startsWith('sha384:')
    ? (['sha384', signature.slice(7)] as const)
    : (['sha1', signature.startsWith('sha1:') ? signature.slice(5) : signature] as const);
  const expected = Buffer.from(hmacHex(algorithm, keys.secret, transloadit), 'hex');
  const presented = /^[0-9a-f]+$/i.test(hex) ? Buffer.from(hex, 'hex') : Buffer.alloc(0);
  return presented.length === expected.length && crypto.timingSafeEqual(presented, expected);
}

/** Where an Assembly stands, as a bundle volume takes it. */
export type AssemblyOutcome =
  | { kind: 'running' }
  | { kind: 'completed'; filesMissing: number }
  | { kind: 'failed'; failure: 'packing_failed' | 'upload_aborted' | 'canceled' };

/**
 * An Assembly status as a volume's outcome: an `error` fails it whatever `ok` says, and an abort for want of uploads or
 * a cancel fails it too. The files missing are the import steps it ignored an error of.
 */
export function assemblyOutcome(status: AssemblyStatus): AssemblyOutcome {
  if (status.error) return { kind: 'failed', failure: 'packing_failed' };
  if (status.ok === 'REQUEST_ABORTED') return { kind: 'failed', failure: 'upload_aborted' };
  if (status.ok === 'ASSEMBLY_CANCELED') return { kind: 'failed', failure: 'canceled' };
  if (status.ok !== 'ASSEMBLY_COMPLETED') return { kind: 'running' };
  const steps = status.ignored_errors?.flatMap(({ step }) => (step && importStepPattern.test(step) ? [step] : []));
  return { kind: 'completed', filesMissing: steps ? new Set(steps).size : (status.ignored_error_count ?? 0) };
}
