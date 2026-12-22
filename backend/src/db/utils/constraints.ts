// review:unreviewed

/** Column length constraints, re-exported by `#/schemas` so Zod validation matches the DB. */
export const maxLength = {
  /** Entity ids, foreign keys and other id-like references. */
  id: 50,
  /** Standard text fields such as name, email and slug. */
  field: 255,
  /** Rich text and HTML content. */
  html: 1_000_000,
  /** URLs and storage keys. */
  url: 2048,
} as const;

/** Longest tenant id; `tenantIdPattern` gives its characters. */
export const tenantIdLength = 24;
