import { Zip, ZipDeflate } from 'fflate';
import { type BundleEntry, bundlePathKey, isFileEntry, isSafeBundlePath, utf8Length } from 'shared/bundle/entries';
import { bundleLimits } from 'shared/bundle/limits';
import { openZipTarget, type ZipTarget } from '~/modules/bundle/zip-target';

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

export interface ZipToDiskOptions {
  signal?: AbortSignal;
  /** Called after each entry with the entries and their UTF-8 bytes written so far. */
  onProgress?: (progress: { entries: number; bytes: number }) => void;
}

/** Writes text entries into a zip, into a target opened before or one it opens for a file name; null when the user closed the picker. */
export async function zipToDisk(
  entries: Iterable<BundleEntry> | AsyncIterable<BundleEntry>,
  fileNameOrTarget: string | ZipTarget,
  { signal, onProgress }: ZipToDiskOptions = {},
): Promise<{ entries: number; bytes: number } | null> {
  // First, ahead of the entries' reads: the save picker needs the user gesture
  const target = typeof fileNameOrTarget === 'string' ? await openZipTarget(fileNameOrTarget) : fileNameOrTarget;
  if (!target) return null;

  const writer = createZipWriter(target);
  const tally = createZipTally(target);
  try {
    for await (const entry of entries) {
      signal?.throwIfAborted();
      if (isFileEntry(entry)) throw new ZipRefusedError('file_entry', entry.path);
      const { path, text } = entry;
      // Refused, never rewritten: a document's links name the path it was given
      tally.add(path, utf8Length(text));
      await writer.add(path, new TextEncoder().encode(text), 6);
      onProgress?.({ ...tally.written });
    }
    signal?.throwIfAborted();
    await writer.finish();
  } catch (error) {
    // The file is dropped whatever ended the write
    await target.abort().catch(() => undefined);
    throw error;
  }
  return tally.written;
}

/** A file the browser holds, for `zipFiles`. */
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
