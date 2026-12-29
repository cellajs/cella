// review:unreviewed

import { appConfig } from 'shared';
import { nanoid } from 'shared/utils/nanoid';
import { type AssemblyStatus, postAssembly, signedParamsExpiry, TransloaditError, transloaditKeys, uploadOverheadBytes } from '#/lib/transloadit';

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

  const expires = signedParamsExpiry();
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

/** Params of a bundle volume's Assembly; imported files count against `max_number_of_files` only, never `max_size`. */
function bundleAssemblyParams(input: BundleAssemblyInput, auth: { key: string; expires: string; nonce: string }) {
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
