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
 * A service bundle's `external` patterns: `packages` and the shared ones load from disk, and the rest is inlined.
 * @throws Error when the bundle would inline a `dependencies` entry: a service image installs `dependencies` alone.
 */
export function serviceBundleExternals(packages: readonly string[], dependencies: Readonly<Record<string, string>>): { external: RegExp[] } {
  const external = [...sharedPatterns, ...packages.map((name) => `${escapeRegExp(name)}(?:\\/|$)`)].map((pattern) => new RegExp(`^${pattern}`));

  const inlined = Object.keys(dependencies).filter((name) => !external.some((pattern) => pattern.test(name)));
  if (inlined.length) {
    throw new Error(`The bundle inlines these, so move them to devDependencies (or keep them on disk): ${inlined.join(', ')}`);
  }

  return { external };
}
