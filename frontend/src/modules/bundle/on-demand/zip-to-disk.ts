import { Zip, ZipDeflate } from 'fflate';
import { type BundleTextEntry, bundlePathKey, isSafeBundlePath, utf8Length } from 'shared/bundle/entries';
import { bundleLimits } from 'shared/bundle/limits';
import type { ZipTarget } from '~/modules/bundle/zip-target';

/** Writes entries into `target` one after the other, each awaited so a slow disk holds the writer back. */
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
    /** Level 0 keeps the bytes as they are, in deflate's stored blocks: a streamed entry of method 0 has no end a reader in order can find. */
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

export type ZipRefusal = 'too_many_entries' | 'too_large' | 'unsafe_path' | 'duplicate_path' | 'file_entry';

/** Why a zip written in the browser refused an entry, and which. */
export class ZipRefusedError extends Error {
  reason: ZipRefusal;
  path: string;

  constructor(reason: ZipRefusal, path: string) {
    super(`A zip written in the browser refused ${path}: ${reason}`);
    this.name = 'ZipRefusedError';
    this.reason = reason;
    this.path = path;
  }
}

/** Counts a zip's entries and bytes, refusing an entry past `target`'s limits. */
function createZipTally(target: ZipTarget) {
  // fflate writes no zip64; memory holds far less
  const maxBytes = target.streamsToDisk ? bundleLimits.bytesPerVolume : bundleLimits.browserMemoryBytes;
  const written = { entries: 0, bytes: 0 };
  const keys = new Set<string>();
  return {
    written,
    add(path: string, bytes: number) {
      if (!isSafeBundlePath(path)) throw new ZipRefusedError('unsafe_path', path);
      if (keys.has(bundlePathKey(path))) throw new ZipRefusedError('duplicate_path', path);
      keys.add(bundlePathKey(path));
      written.entries++;
      written.bytes += bytes;
      if (written.entries > bundleLimits.browserZipEntries) throw new ZipRefusedError('too_many_entries', path);
      if (written.bytes > maxBytes) throw new ZipRefusedError('too_large', path);
    },
  };
}

/** Writes text entries into a zip in `target`; `onProgress` hears the count of entries written so far. */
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
      // Refused, never rewritten: a document's links name the path it was given
      tally.add(path, utf8Length(text));
      await writer.add(path, new TextEncoder().encode(text), 6);
      onProgress(tally.written.entries);
    }
    signal.throwIfAborted();
    await writer.finish();
  } catch (error) {
    // The file is dropped whatever ended the write
    await target.abort().catch(() => undefined);
    throw error;
  }
}

/** A file the browser holds, to write into a zip. */
export interface ZipFile {
  path: string;
  bytes: Uint8Array;
  /** False keeps its bytes as they are, for a file compressed already, such as a picture or a PDF. */
  deflate: boolean;
}

/** Writes files into `target` in order, refused as `zipToDisk` refuses; how many went in. A zip that holds none is dropped. */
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
