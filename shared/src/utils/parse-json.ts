// review:unreviewed

/** Parses JSON `text`, returning undefined on invalid JSON for downstream schema or guard rejection. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
