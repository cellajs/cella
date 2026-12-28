// review:unreviewed

import { escapeRegExp } from '../utils/escape-regexp.ts';

/** OpenTelemetry instruments only modules the loader hands it, `pg` included; pino starts threads from file paths. */
const sharedPatterns = [
  String.raw`pg(?:\/|$)`,
  String.raw`@opentelemetry\/`,
  String.raw`pino(?:-|\/|$)`,
  String.raw`thread-stream(?:\/|$)`,
  String.raw`sonic-boom(?:\/|$)`,
];

/**
 * A service bundle's `external` patterns: its package's `dependencies` and the shared patterns load from disk, and the
 * rest is inlined. A package the bundle can inline goes in `devDependencies`: the service image installs `dependencies` alone.
 */
export const serviceBundleExternals = (dependencies: Readonly<Record<string, string>>): RegExp[] =>
  [...sharedPatterns, ...Object.keys(dependencies).map((name) => `${escapeRegExp(name)}(?:\\/|$)`)].map((pattern) => new RegExp(`^${pattern}`));
