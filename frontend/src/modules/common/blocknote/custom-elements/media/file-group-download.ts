import i18n from 'i18next';
import { appConfig } from 'shared';
import { safeFileName, takenPaths, uniquePath } from 'shared/bundle/entries';
import { bundleLimits } from 'shared/bundle/limits';
import { downloadFile } from '~/lib/export';
import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';
import { defaultExportName } from '~/modules/bundle/export-definition';
import type { ZipFile } from '~/modules/bundle/on-demand/zip-to-disk';
import { memoryZipTarget, openZipTarget, type ZipTarget } from '~/modules/bundle/zip-target';
import { sizeOf, stringProp } from '~/modules/common/blocknote/custom-elements/media/file-groups';
import { type CustomBlock, isMediaBlock } from '~/modules/common/blocknote/types';
import { toaster } from '~/modules/common/toaster/toaster';
import { formatList } from '~/utils/format-list';

export interface GroupDownloadOptions {
  /** The zip's name without `.zip`; without one it is named by the date. */
  zipName?: string;
  signal?: AbortSignal;
  /** Called with the bytes fetched so far. */
  onProgress?: (bytes: number) => void;
}

type FetchedFile = ZipFile & { bytes: Uint8Array<ArrayBuffer>; type: string };

// Of what a group holds, only SVG shrinks under deflate: pictures, video, PDF and Office files are compressed already
const deflates = (name: string, mimeType: string) => mimeType === 'image/svg+xml' || (!mimeType && /\.svg$/i.test(name));

/** `promise`, or its rejection with the signal's reason once the signal aborts. */
const unlessAborted = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> =>
  signal
    ? Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          if (signal.aborted) reject(signal.reason);
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      ])
    : promise;

/** A body's bytes in one buffer, each chunk's length reported as it arrives. */
async function readBody(body: ReadableStream<Uint8Array<ArrayBuffer>>, onChunk: (length: number) => void) {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  const reader = body.getReader();
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    chunks.push(read.value);
    length += read.value.length;
    onChunk(read.value.length);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** A file's bytes and the content type it was served with; null when it cannot be fetched. An abort throws. */
async function fetchFile(url: string, signal: AbortSignal | undefined, onChunk: (length: number) => void) {
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) return null;
    const bytes = response.body ? await readBody(response.body, onChunk) : new Uint8Array(0);
    return { bytes, type: response.headers.get('content-type') ?? '' };
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

const saveAsItself = (file: FetchedFile) => downloadFile(file.path, new Blob([file.bytes], { type: file.type }));

async function saveFromMemory(files: AsyncGenerator<FetchedFile>, fileName: string, signal?: AbortSignal) {
  const opening: FetchedFile[] = [];
  for (let count = 0; count < 2; count++) {
    const next = await files.next();
    if (next.done) break;
    opening.push(next.value);
  }
  if (opening.length < 2) {
    for (const file of opening) saveAsItself(file);
    return opening.length;
  }
  // Loaded once a second file arrives: a lone file needs no zip, nor a chunk that could fail to load
  const { zipFiles } = await import('~/modules/bundle/on-demand/zip-to-disk');
  async function* asTheyArrive() {
    for (let file = opening.shift(); file; file = opening.shift()) yield file;
    yield* files;
  }
  return zipFiles(asTheyArrive(), memoryZipTarget(fileName), signal);
}

/** One download after another: a browser may ask once to allow several. */
async function saveEach(files: AsyncIterable<FetchedFile>) {
  let saved = 0;
  for await (const file of files) {
    saveAsItself(file);
    saved++;
  }
  return saved;
}

/** Saves a file group as one zip and a lone file as itself, naming in a toast each file it could not fetch. */
export async function downloadGroupFiles(
  blocks: readonly CustomBlock[],
  media: RefContext,
  { zipName, signal, onProgress }: GroupDownloadOptions = {},
) {
  const files = blocks.filter(isMediaBlock);
  if (files.length === 0) return;
  const fileName = safeFileName(`${zipName || defaultExportName({ name: i18n.t('c:file_other') })}.zip`);
  // A file without a size may be as large as an upload can be
  const estimate = files.reduce((sum, { props }) => sum + (sizeOf(props) ?? appConfig.uppy.defaultRestrictions.maxFileSize), 0);
  const largeGroup = files.length > 1 && estimate > bundleLimits.browserMemoryBytes;
  let target: ZipTarget | null | undefined;
  try {
    // Before anything else is awaited: the save picker needs the click's user activation
    target = largeGroup ? await openZipTarget(fileName) : undefined;
    if (target === null) return;

    // All at once: the presigned URLs then come in one request
    const urls = await unlessAborted(Promise.all(files.map(({ props }) => resolveOriginalFileUrl(props, media))), signal);
    const missing: string[] = [];
    const taken = takenPaths();
    let fetchedBytes = 0;
    const reportChunk = (length: number) => {
      fetchedBytes += length;
      onProgress?.(fetchedBytes);
    };
    async function* fetchFiles(): AsyncGenerator<FetchedFile> {
      for (const [index, { props }] of files.entries()) {
        const name = stringProp(props, 'name');
        const mimeType = stringProp(props, 'mimeType');
        const fetched = urls[index] ? await fetchFile(urls[index], signal, reportChunk) : null;
        if (!fetched) {
          missing.push(name || i18n.t('c:file'));
          continue;
        }
        // Numbered as they arrive: a file left out takes no name from one that made it
        yield {
          path: uniquePath(safeFileName(name), taken),
          bytes: fetched.bytes,
          type: mimeType || fetched.type,
          deflate: deflates(name, mimeType),
        };
      }
    }

    let saved: number;
    if (!largeGroup) saved = await saveFromMemory(fetchFiles(), fileName, signal);
    else if (target?.streamsToDisk) {
      const { zipFiles } = await import('~/modules/bundle/on-demand/zip-to-disk');
      saved = await zipFiles(fetchFiles(), target, signal);
    }
    // Without a save picker the zip would not fit in memory
    else saved = await saveEach(fetchFiles());

    signal?.throwIfAborted();
    if (saved === 0) toaster.error(i18n.t('error:download_failed'));
    else if (missing.length > 0) toaster.warning(i18n.t('c:files_not_downloaded', { count: missing.length }), { description: formatList(missing) });
  } catch {
    await target?.abort().catch(() => undefined);
    if (!signal?.aborted) toaster.error(i18n.t('error:download_failed'));
  }
}
