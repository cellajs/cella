// review:unreviewed

/** Audited cast of an object to a string-keyed record for reading dynamic hierarchy columns. */
export const asRecord = (value: object): Record<string, unknown> => value as Record<string, unknown>;

/** Whether a value is an object whose keys can be read: not null and not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
