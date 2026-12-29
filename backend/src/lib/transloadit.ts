// review:unreviewed

import crypto from 'node:crypto';
import { z } from '@hono/zod-openapi';
import { appConfig, type UploadTemplateId } from 'shared';
import { transloaditService, uploadTemplates } from 'shared/upload-templates';
import { uploadStorage } from 'shared/upload-visibility';
import { nanoid } from 'shared/utils/nanoid';
import { parseJson } from 'shared/utils/parse-json';
import { env } from '#/env';
import { guardedFetch, readCapped } from '#/lib/guarded-fetch';
import { safeEqual } from '#/utils/safe-equal';

/** The same signed params create another assembly until they expire; the uploader needs them only minutes. */
const signedParamsLifetimeMs = 15 * 60 * 1000;

/** Request-body overhead Transloadit counts against `max_size`, on top of the files themselves. */
export const uploadOverheadBytes = 1024 * 1024;

const assembliesEndpoint = `${transloaditService}/assemblies`;

/** When params signed now expire, in Transloadit's `expires` format: `YYYY/MM/DD HH:mm:ss+00:00`. */
export const signedParamsExpiry = () =>
  new Date(Date.now() + signedParamsLifetimeMs)
    .toISOString()
    .replace(/-/g, '/')
    .replace(/T/, ' ')
    .replace(/\.\d+Z$/, '+00:00');

const hmacHex = (algorithm: 'sha1' | 'sha384', secret: string, text: string) =>
  crypto.createHmac(algorithm, secret).update(text, 'utf8').digest('hex');

// Transloadit request signing requires HMAC-SHA384; this is message authentication, not password storage
const signParams = (paramsText: string, secret: string) => `sha384:${hmacHex('sha384', secret, paramsText)}`;

/** Whether the backend holds Transloadit keys. */
export const isTransloaditConfigured = (): boolean => transloaditKeys() !== null;

/** The backend's Transloadit key and secret; null when either is not set. */
export function transloaditKeys() {
  const { TRANSLOADIT_KEY: key, TRANSLOADIT_SECRET: secret } = env;
  return key && secret ? { key, secret } : null;
}

/**
 * Signed assembly params for one upload, capped in file count and total size regardless of the client's restrictions.
 * @returns The params and their signature, or null when Transloadit is not configured.
 */
export function signedUploadParams(templateId: UploadTemplateId, sub: string, maxFiles = appConfig.uploads.maxFilesPerUpload) {
  const keys = transloaditKeys();
  if (!keys) return null;

  const expires = signedParamsExpiry();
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
}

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
  results: z.record(z.string(), z.array(z.object({ meta: z.object({ hash: z.string().optional() }).optional() }))).optional(),
});

export type AssemblyStatus = z.infer<typeof assemblyStatusSchema>;

/** The status in an Assembly's JSON text; undefined for text that is no status. */
export const parseAssemblyStatus = (text: string): AssemblyStatus | undefined => assemblyStatusSchema.safeParse(parseJson(text)).data;

/** Thrown when an Assembly is rejected or unreachable; `code` is Transloadit's or the transport's error code, never params. */
export class TransloaditError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`Transloadit rejected or did not respond: ${code}`);
    this.name = 'TransloaditError';
    this.code = code;
  }
}

/** A status JSON holds the full params, about 2 KB per file: 4 MiB covers the largest volume twice. */
const statusMaxBytes = 4 * 1024 * 1024;

/**
 * Creates an Assembly from signed params.
 * @throws TransloaditError when Transloadit rejects the Assembly or does not respond.
 */
export async function postAssembly(paramsText: string, secret: string, fields: Record<string, string> = {}): Promise<AssemblyStatus> {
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
}

/**
 * Fetches an Assembly's status from its URL, which needs no key.
 * @throws TransloaditError for a URL outside transloadit.com, an oversized response, or invalid status JSON.
 */
export async function fetchAssemblyStatus(statusUrl: string): Promise<AssemblyStatus> {
  if (!isAssemblyUrl(statusUrl)) throw new TransloaditError('status_url_rejected');
  const response = await guardedFetch(statusUrl, { maxBytes: statusMaxBytes, timeoutMs: 20_000 }).catch(() => {
    throw new TransloaditError('unreachable');
  });
  const status = parseAssemblyStatus(response.text);
  if (!status) throw new TransloaditError(`http_${response.status}`);
  return status;
}

function isAssemblyUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, username, password } = new URL(url);
  return protocol === 'https:' && !username && !password && (hostname === 'transloadit.com' || hostname.endsWith('.transloadit.com'));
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
