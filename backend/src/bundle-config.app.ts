// review:unreviewed

/**
 * Packages the app's service bundles load from disk (a native addon, a driver the tracing SDK patches); see `serviceBundleExternals`.
 * Imported by every service's `rolldown.config.ts`, which no tsconfig covers, so only a build reports a mistake here.
 * @public
 */
export const appKeepOnDisk: readonly string[] = [];

/**
 * The app's own bundles beside `main.js`, such as a process its code starts by path: a bundle's name to its source,
 * from `backend/`. Each builds self-contained, as `main` does.
 * @public
 */
export const appEntries: Readonly<Record<string, string>> = {};
