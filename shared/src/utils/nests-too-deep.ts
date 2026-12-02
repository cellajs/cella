/** Bracket levels a document may nest, about 60 nested blocks: every walker over the blocks recurses once per level. */
export const maxBlockDepth = 128;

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

/** Whether `json` nests arrays and objects past maxBlockDepth, counting brackets outside strings, before any parse. */
export const nestsTooDeep = (json: string): boolean => bracketDepth(json, maxBlockDepth + 1) > maxBlockDepth;
