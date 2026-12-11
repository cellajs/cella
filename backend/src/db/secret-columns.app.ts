// review status:unreviewed

/**
 * The app's secret-bearing columns by table name (pinned; apps list theirs), which `secret-columns.ts` adds to its own:
 * response schemas omit them, logs redact them and CDC strips them. Only the app's own tables: a table the
 * template lists is a type error in `secret-columns.ts`, which keeps the template's list whole. A leaf: it imports
 * nothing.
 */
export const appSecretColumns = {} as const satisfies Record<string, readonly string[]>;

/** The app's columns whose name matches `secretColumnPattern` but that hold no secret, each with its reason. */
export const appSecretLookingColumns = {} as const satisfies Record<string, readonly string[]>;
