// review:unreviewed

import type { StartBundleVolumeResponse } from 'sdk';
import type { BundleTextEntry } from 'shared/bundle/entries';
import { defaultOptions, Upload } from 'tus-js-client';

type VolumeUploadTarget = Pick<StartBundleVolumeResponse, 'tusUrl' | 'assemblyUrl'>;

/** `cause` is the last attempt's error, or the error that rejected a target outside Transloadit. */
export class TextUploadError extends Error {
  path: string;

  constructor(path: string, cause: unknown) {
    super(`The text entry ${path} did not upload`, { cause });
    this.name = 'TextUploadError';
    this.path = path;
  }
}

const parallelUploads = 4;
const attemptsPerEntry = 3;
// tus-js-client waits on a request with no response forever: an attempt without progress for this long starts again
const stallMs = 30_000;
// Once every byte is sent, the packer may take a while to respond to the last request: that wait does not count as a stall
const responseMs = 120_000;
const stallCheckMs = 5_000;

class StalledError extends Error {}

/** Whether a URL the server returned is Transloadit's, the only place the organization's text may go. */
const isPackerUrl = (value: string) => {
  try {
    const { protocol, hostname } = new URL(value);
    return protocol === 'https:' && (hostname === 'transloadit.com' || hostname.endsWith('.transloadit.com'));
  } catch {
    return false;
  }
};

/** A later attempt resumes `upload.url`: a fully sent upload completes and never joins the packing job twice. */
function uploadOnce(target: VolumeUploadTarget, entry: BundleTextEntry, signal: AbortSignal, upload: { url: string | null }) {
  return new Promise<void>((resolve, reject) => {
    let lastActivity = Date.now();
    let allSent = false;
    let settled = false;
    const tus = new Upload(new Blob([entry.text], { type: 'text/plain' }), {
      endpoint: target.tusUrl,
      ...(upload.url && { uploadUrl: upload.url }),
      metadata: { assembly_url: target.assemblyUrl, fieldname: 'file', filename: entry.path.split('/').pop() ?? 'file', path: entry.path },
      retryDelays: [1000, 3000, 10_000, 20_000],
      // Transloadit responds to a burst of uploads with 429, which retries like a server error
      onShouldRetry: (error, attempt, options) =>
        error.originalResponse?.getStatus() === 429 || !!defaultOptions.onShouldRetry?.(error, attempt, options),
      // Resumed through `uploadUrl` within this run only: a stored fingerprint would outlive the job
      storeFingerprintForResuming: false,
      onUploadUrlAvailable: () => {
        upload.url = tus.url;
      },
      onProgress: (sent, total) => {
        lastActivity = Date.now();
        allSent = sent >= total;
      },
      onSuccess: () => settle(),
      onError: (error) => settle(error),
    });

    const stallTimer = setInterval(() => {
      if (Date.now() - lastActivity < (allSent ? responseMs : stallMs)) return;
      void tus.abort();
      settle(new StalledError());
    }, stallCheckMs);
    const onAbort = () => {
      void tus.abort();
      settle(signal.reason);
    };

    function settle(error?: unknown) {
      if (settled) return;
      settled = true;
      clearInterval(stallTimer);
      signal.removeEventListener('abort', onAbort);
      if (error === undefined) resolve();
      else reject(error);
    }

    signal.addEventListener('abort', onAbort, { once: true });
    tus.start();
  });
}

async function uploadEntry(target: VolumeUploadTarget, entry: BundleTextEntry, signal: AbortSignal) {
  const upload: { url: string | null } = { url: null };
  let lastError: unknown;
  for (let attempt = 0; attempt < attemptsPerEntry; attempt++) {
    signal.throwIfAborted();
    try {
      return await uploadOnce(target, entry, signal, upload);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      lastError = error;
    }
  }
  throw new TextUploadError(entry.path, lastError);
}

/** @throws TextUploadError for an entry that failed every attempt or a target outside Transloadit. */
export async function uploadVolumeTexts(
  target: VolumeUploadTarget,
  entries: readonly BundleTextEntry[],
  { signal, onUploaded }: { signal: AbortSignal; onUploaded?: (done: number) => void },
): Promise<void> {
  if (!isPackerUrl(target.tusUrl) || !isPackerUrl(target.assemblyUrl)) {
    throw new TextUploadError(entries[0]?.path ?? '', new Error('The upload target is not a Transloadit address'));
  }
  const stop = new AbortController();
  const stopOnAbort = () => stop.abort(signal.reason);
  signal.addEventListener('abort', stopOnAbort, { once: true });

  let next = 0;
  let done = 0;
  const uploadInTurn = async () => {
    while (next < entries.length) {
      const entry = entries[next++];
      await uploadEntry(target, entry, stop.signal);
      onUploaded?.(++done);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(parallelUploads, entries.length) }, () =>
        uploadInTurn().catch((error) => {
          stop.abort(error);
          throw error;
        }),
      ),
    );
  } finally {
    signal.removeEventListener('abort', stopOnAbort);
  }
}
