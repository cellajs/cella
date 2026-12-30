// review:unreviewed

import { Zip, ZipDeflate } from 'fflate';
import { type BundleTextEntry, bundlePathKey, isSafeBundlePath, utf8Length } from 'shared/bundle/entries';
import { browserMemoryBytes, browserZipEntries, bundleLimits } from 'shared/bundle/limits';
import type { ZipTarget } from '~/modules/bundle/helpers/zip-target';

export type ZipRejection = 'too_many_entries' | 'too_large' | 'unsafe_path' | 'duplicate_path' | 'file_entry';

export class ZipRejectedError extends Error {
  reason: ZipRejection;
  path: string;

  constructor(reason: ZipRejection, path: string) {
    super(`A zip written in the browser rejected ${path}: ${reason}`);
    this.name = 'ZipRejectedError';
    this.reason = reason;
    this.path = path;
  }
}

export async function zipToDisk(
  entries: readonly BundleTextEntry[],
  target: ZipTarget,
  { signal, onProgress }: { signal: AbortSignal; onProgress: (written: number) => void },
): Promise<void> {
  const writer = createZipWriter(target);
  const tally = createZipTally(target);
  try {
    for (const { path, text } of entries) {
      signal.throwIfAborted();
      // Rejected, never rewritten: a document's links name the path it was given
      tally.add(path, utf8Length(text));
      await writer.add(path, new TextEncoder().encode(text), 6);
      onProgress(tally.written.entries);
    }
    signal.throwIfAborted();
    await writer.finish();
  } catch (error) {
    await target.abort().catch(() => undefined);
    throw error;
  }
}

/** Awaits each entry's write: a slow disk holds the writer back. */
function createZipWriter(target: ZipTarget) {
  let written = Promise.resolve();
  let failure: Error | null = null;

  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    // fflate hands out a view on a buffer it owns and reuses
    else written = written.then(() => target.write(new Uint8Array(chunk)));
  });

  const settle = async () => {
    await written;
    if (failure) throw failure;
  };

  return {
    /** Level 0 uses deflate's stored blocks: a sequential reader cannot find where a streamed method-0 entry ends. */
    async add(path: string, bytes: Uint8Array, level: 0 | 6) {
      const entry = new ZipDeflate(path, { level });
      zip.add(entry);
      entry.push(bytes, true);
      await settle();
    },
    async finish() {
      zip.end();
      await settle();
      await target.close();
    },
  };
}

function createZipTally(target: ZipTarget) {
  // fflate writes no zip64; memory holds far less
  const maxBytes = target.streamsToDisk ? bundleLimits.bytesPerVolume : browserMemoryBytes;
  const written = { entries: 0, bytes: 0 };
  const keys = new Set<string>();
  return {
    written,
    add(path: string, bytes: number) {
      if (!isSafeBundlePath(path)) throw new ZipRejectedError('unsafe_path', path);
      if (keys.has(bundlePathKey(path))) throw new ZipRejectedError('duplicate_path', path);
      keys.add(bundlePathKey(path));
      written.entries++;
      written.bytes += bytes;
      if (written.entries > browserZipEntries) throw new ZipRejectedError('too_many_entries', path);
      if (written.bytes > maxBytes) throw new ZipRejectedError('too_large', path);
    },
  };
}

export interface ZipFile {
  path: string;
  bytes: Uint8Array;
  /** False stores the bytes as they are, for a file compressed already. */
  deflate: boolean;
}

/** Returns how many files went in; a zip that holds none is dropped. */
export async function zipFiles(files: Iterable<ZipFile> | AsyncIterable<ZipFile>, target: ZipTarget, signal?: AbortSignal): Promise<number> {
  const writer = createZipWriter(target);
  const tally = createZipTally(target);
  try {
    for await (const { path, bytes, deflate } of files) {
      signal?.throwIfAborted();
      tally.add(path, bytes.length);
      await writer.add(path, bytes, deflate ? 6 : 0);
    }
    signal?.throwIfAborted();
    if (tally.written.entries > 0) await writer.finish();
    else await target.abort();
  } catch (error) {
    await target.abort().catch(() => undefined);
    throw error;
  }
  return tally.written.entries;
}
