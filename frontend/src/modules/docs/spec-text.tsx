// review status:unreviewed

import { HighlightText } from '~/modules/common/match-highlight/highlight-text';

/** Renders backtick spans of OpenAPI prose as code; every part keeps the search highlights. */
export function SpecText({ text }: { text: string }) {
  const parts = text.split('`');
  // An unpaired backtick leaves the text as written
  if (parts.length % 2 === 0) return <HighlightText text={text} />;

  return parts.map((part, index) =>
    index % 2 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
      <code key={index} className="bg-muted text-foreground rounded-md box-decoration-clone px-1.5 py-0.5 text-[0.875em] font-medium wrap-anywhere">
        <HighlightText text={part} />
      </code>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
      <HighlightText key={index} text={part} />
    ),
  );
}
