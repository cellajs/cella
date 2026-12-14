// review:unreviewed

/** The value JSON `text` holds, or undefined when it is no JSON: a schema or a guard then refuses it by name. */
export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
