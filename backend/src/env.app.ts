// review status:unreviewed

/** The app's own variables (pinned; apps list theirs), which the backend's env schema in `env.ts` spreads after its own. */
export const appEnvShape = {};

/**
 * The app's checks across its variables, which the env schema adds as issues; an app narrows `values` to its shape.
 * @returns Each issue as its variable and message, in the order they are added; empty when all pass.
 */
export const appEnvIssues = (_values: Readonly<Record<string, unknown>>): [name: string, message: string][] => [];
