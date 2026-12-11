// review status:unreviewed

import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { useMatchRanges } from '~/modules/common/match-highlight/match-scope';
import { cn } from '~/utils/cn';

// The kept end: 12 characters for an extension or domain, up to 20 to start at a word or an `@`.
const keptEndLength = 12;
const maxKeptEndLength = 20;

interface MiddleCutProps {
  text: string;
  /** Takes the link underline, which stops at this inline-flex box. */
  className?: string;
}

export function MiddleCut({ text, className }: MiddleCutProps) {
  const [matchStart] = useMatchRanges(text)[0] ?? [];
  const endStart = Math.max(text.length - keptEndLength, Math.ceil(text.length / 2));
  const boundary = Math.max(text.lastIndexOf(' ', endStart) + 1, text.lastIndexOf('@', endStart));
  const naturalSplit = boundary > 0 && text.length - boundary <= maxKeptEndLength ? boundary : endStart;
  // A match the ellipsis could hide starts the kept end if the kept end stays within twice `maxKeptEndLength`.
  const splitAt =
    matchStart !== undefined && matchStart < naturalSplit && text.length - matchStart <= 2 * maxKeptEndLength ? matchStart : naturalSplit;

  return (
    <span data-whole-text={text} className={cn('inline-flex max-w-full min-w-0', className)}>
      <span className="sr-only">{text}</span>
      <span aria-hidden className="overflow-hidden text-ellipsis whitespace-pre">
        <HighlightText text={text.slice(0, splitAt)} />
      </span>
      <span aria-hidden className="max-w-full shrink-0 overflow-hidden text-ellipsis whitespace-pre">
        <HighlightText text={text.slice(splitAt)} />
      </span>
    </span>
  );
}
