// review:unreviewed

import { type RefContext, resolveOriginalFileUrl } from '~/modules/attachment/helpers/resolve-url';

/** A text file past this size is left to the download. */
export const maxTextFileBytes = 512 * 1024;

/** Reads a response's text up to `maxBytes`; a longer body is cancelled and gives undefined. */
export const readTextUpTo = async (response: Response, maxBytes: number): Promise<string | undefined> => {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    void response.body?.cancel();
    return undefined;
  }
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let bytes = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    bytes += chunk.value.byteLength;
    if (bytes > maxBytes) {
      void reader.cancel();
      return undefined;
    }
    chunks.push(chunk.value);
  }
  return new Blob(chunks).text();
};

/** A block's file as uploaded, read as text: null when it does not load, undefined past `maxBytes`. */
export const loadFileText = async (file: { url: string; attachmentId?: string }, context: RefContext, maxBytes: number) => {
  const url = await resolveOriginalFileUrl(file, context).catch(() => '');
  const response = url ? await fetch(url).catch(() => null) : null;
  return response?.ok ? readTextUpTo(response, maxBytes).catch(() => null) : null;
};
