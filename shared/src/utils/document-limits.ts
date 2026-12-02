/**
 * The request bytes (`documentRequestBytes`) a document may take: under the 1,000,000 characters the server stores,
 * with room in the 1 MiB request body for the request's other fields and for edits made at the same time.
 */
export const maxDocumentRequestBytes = 900_000;

/** The UTF-8 bytes of a document's JSON as a JSON string inside a request body, without its quotes; never fewer than its characters. */
export const documentRequestBytes = (json: string): number => new TextEncoder().encode(JSON.stringify(json)).length - 2;

/** Bracket levels a document may nest, about 60 nested blocks: every walker over the blocks recurses once per level. */
export const maxBlockDepth = 128;

/** Block levels a walk over a stored document follows at most, whatever it holds: each level takes a stack frame. */
export const maxWalkedBlockLevels = 100;

/** The deepest level `json` nests arrays and objects to, counting brackets outside strings, before any parse; it stops counting at `stopAt`. */
export const bracketDepth = (json: string, stopAt = Number.POSITIVE_INFINITY): number => {
  let depth = 0;
  let deepest = 0;
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const char = json[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '[' || char === '{') {
      depth++;
      if (depth <= deepest) continue;
      deepest = depth;
      if (deepest >= stopAt) return deepest;
    } else if (char === ']' || char === '}') depth--;
  }
  return deepest;
};

/** Whether `json` nests arrays and objects past `maxBlockDepth`. */
export const nestsTooDeep = (json: string): boolean => bracketDepth(json, maxBlockDepth + 1) > maxBlockDepth;

/**
 * Why the server would refuse a document's JSON.
 * @returns Null for a document that fits.
 * @public
 */
export const documentLimitExceeded = (json: string): 'too_large' | 'too_deep' | null =>
  documentRequestBytes(json) > maxDocumentRequestBytes ? 'too_large' : nestsTooDeep(json) ? 'too_deep' : null;
