import '~/modules/common/match-highlight/match-highlight.css';
import type { ReactNode } from 'react';
import { useMatchRanges } from '~/modules/common/match-highlight/match-scope';
import { cn } from '~/utils/cn';

/** Under an ancestor with `data-match-current`, the marks take the current-match style. */
export function HighlightText({ text }: { text: string }): ReactNode {
  const ranges = useMatchRanges(text);
  if (!ranges.length) return text;

  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} data-match="">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

interface MatchReasonProps {
  /** Searched text whose column is hidden below `md`. */
  text: string | null | undefined;
  /** Text the row shows; a match in it hides the reason. */
  shownText: string;
  className?: string;
}

/** Below `md`, shows why a row matched when the match is in a hidden column. */
export function MatchReason({ text, shownText, className }: MatchReasonProps) {
  const hasMatch = useMatchRanges(text ?? '').length > 0;
  const isShownMatch = useMatchRanges(shownText).length > 0;
  if (!text || !hasMatch || isShownMatch) return null;

  return (
    <span className={cn('text-muted-foreground block truncate text-xs md:hidden', className)}>
      <HighlightText text={text} />
    </span>
  );
}
