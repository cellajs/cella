// review:unreviewed

import { HighlightText } from '~/modules/common/match-highlight/highlight-text';

const scopeSegments = /\/(tenant|organization)s\/\{\1Id\}/g;

/** Shortens the tenant and organization segments; assistive technology reads the full path. */
export function ShortPath({ path }: { path: string }) {
  const shortPath = path.replace(scopeSegments, (_, name: string) => `/${name[0]}…/{${name[0]}…Id}`);

  const shortened = shortPath !== path;

  return (
    <>
      {shortened && <span className="sr-only">{path}</span>}
      {/* The mark keeps the leading slash in place inside a dir="rtl" box, which cuts a long path at its start */}
      <span {...(shortened && { 'aria-hidden': true, 'data-tooltip': 'true', 'data-tooltip-content': path })}>
        &lrm;
        <HighlightText text={shortPath} />
      </span>
    </>
  );
}
