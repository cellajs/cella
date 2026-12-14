// review:flipvanhaaren status:reviewed (2026-12-14, d479b423)

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** A release-please heading: `## [0.52.0](compare-url) (2026-12-09)`, or `## 0.1.0 (2026-12-08)` for a first one. */
const releaseHeading = /^## \[?(\d+\.\d+\.\d+)\]?(?:\([^)]*\))? \((\d{4}-\d{2}-\d{2})\)$/gm;

/**
 * The releases of the changelog the docs page `changelog.mdx` imports, newest first, with the moment each came out.
 * The release this build ships came out at the build: release-please dates a heading, in UTC, when it opens the release PR.
 * An earlier one came out at the start of its heading's day, a date-time without an offset that a browser reads as local time.
 * @returns an empty list when the docs hold no changelog page, or the page imports no Markdown file.
 */
export function changelogReleases(docsDir: string, shippedVersion: string) {
  const page = path.join(docsDir, 'changelog.mdx');
  if (!existsSync(page)) return [];
  const source = readFileSync(page, 'utf8').match(/^import \w+ from ['"](.+\.md)['"]/m)?.[1];
  if (!source) return [];
  const changelog = readFileSync(path.resolve(docsDir, source), 'utf8');
  const builtAt = new Date().toISOString();
  return Array.from(changelog.matchAll(releaseHeading), ([, version, date]) => ({
    version,
    releasedAt: version === shippedVersion ? builtAt : `${date}T00:00`,
  }));
}
