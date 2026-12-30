// review:unreviewed

import type { YjsRejection } from './yjs-protocol.ts';

/** Below the server's 1,000,000-character cap, leaving room in a 1 MiB body for other fields and concurrent edits. */
export const maxDocumentRequestBytes = 900_000;

/** UTF-8 bytes of `json` escaped as a string in a request body, quotes excluded; never fewer than its characters. */
export const documentRequestBytes = (json: string): number => new TextEncoder().encode(JSON.stringify(json)).length - 2;

/** The most characters a `name` column holds (`maxLength.field` in backend/src/db/utils/constraints.ts), which bounds a document's title. */
export const titleMaxLength = 255;

/** Bracket levels a description may nest, about 60 nested blocks: every walker over the blocks recurses once per level. */
export const maxBlockDepth = 128;

/** Block levels a walk over a stored description follows at most: each level takes a stack frame. */
export const maxWalkedBlockLevels = 100;

/** The deepest array or object nesting in `json`, counted before any parse; stops counting at `stopAt`. */
export function bracketDepth(json: string, stopAt = Number.POSITIVE_INFINITY): number {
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
}

/** Whether `json` nests arrays and objects past `maxBlockDepth`. */
export const nestsTooDeep = (json: string): boolean => bracketDepth(json, maxBlockDepth + 1) > maxBlockDepth;

/** Reason the server rejects a description's JSON, or null when within limits. */
export const documentRejection = (json: string): YjsRejection | null =>
  documentRequestBytes(json) > maxDocumentRequestBytes ? 'too-large' : nestsTooDeep(json) ? 'too-deep' : null;
