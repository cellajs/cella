// review:unreviewed

import type { ComponentProps } from 'react';
import { useMeasure } from '~/hooks/use-measure';
import { cn } from '~/utils/cn';

/** Decibels below full scale that read as level 0. */
const floorDecibels = 60;
/** A bar and the gap after it, `w-[3px]` and `gap-[2px]`, in pixels like the measure: a phone enlarges the rem. */
const barPitchPx = 5;
/** The bars' room the ellipsis of a cut waveform takes with its gaps: `w-[13px]`. */
const cutBars = 3;

/** A loudness in decibels below full scale as a level from 0 to 1. */
export const levelOfDecibels = (decibels: number) => Math.min(1, Math.max(0.01, (decibels + floorDecibels) / floorDecibels));

/** `count` levels from `levels`: the loudest of each stretch, or a level repeated when there are fewer. */
export const poolLevels = (levels: number[], count: number) =>
  Array.from({ length: count }, (_, bar) => {
    const start = Math.floor((bar * levels.length) / count);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * levels.length) / count));
    return Math.max(...levels.slice(start, end));
  });

interface WaveformProps {
  /** From 0 to 1, evenly over the length: a cut waveform draws one a tenth of a second. */
  levels: number[];
  /** `cut`: a bar a level, and a run longer than the room keeps its start and its end. `fit`: the levels merge into the room. */
  layout: 'cut' | 'fit';
  /** Sizes the room the bars take. */
  className: string;
  /** For the bars themselves, as wide as they draw: a player makes them its seek slider. */
  barsProps?: ComponentProps<'span'> & { [data: `data-${string}`]: string };
}

/** Bars of 3 px, 2 px apart, never stretched; they fill up to `--played`, a share from 0 to 1 an ancestor sets. */
export function Waveform({ levels, layout, className, barsProps }: WaveformProps) {
  const { ref, bounds } = useMeasure<HTMLSpanElement>();
  // The last bar takes no gap after it
  const room = Math.max(1, Math.floor((bounds.width + 2) / barPitchPx));
  const measured = bounds.width > 0;
  // A fit waveform draws once it knows its room: a long file would draw a bar for each level first
  const shown = layout === 'cut' ? levels : !measured ? [] : levels.length > room ? poolLevels(levels, room) : levels;
  const bars = shown.map((level, unit) => ({ unit, level }));
  const kept = layout === 'cut' && measured && bars.length > room ? Math.max(1, Math.floor((room - cutBars) / 2)) : null;

  const drawn = (part: typeof bars) =>
    part.map((bar) => (
      <span
        key={bar.unit}
        // A bar fills by the share of its own time that is played
        className="w-[3px] shrink-0 rounded-full bg-[linear-gradient(to_right,var(--color-primary)_calc((var(--played,0)_*_var(--units)_-_var(--unit))_*_100%),var(--color-muted-foreground)_0)]"
        style={{ height: `${Math.max(bar.level * 100, 10)}%`, '--unit': bar.unit }}
      />
    ));

  return (
    <span
      ref={ref}
      aria-hidden={!barsProps}
      className={cn('flex min-w-0 items-center overflow-hidden', layout === 'fit' && 'justify-center', className)}
    >
      <span {...barsProps} className={cn('flex h-full items-center gap-[2px]', barsProps?.className)} style={{ '--units': bars.length }}>
        {kept === null ? (
          drawn(bars)
        ) : (
          <>
            {drawn(bars.slice(0, kept))}
            <span className="text-muted-foreground w-[13px] shrink-0 text-center text-xs leading-none">…</span>
            {drawn(bars.slice(-kept))}
          </>
        )}
      </span>
    </span>
  );
}
