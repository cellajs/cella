// review status:unreviewed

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
