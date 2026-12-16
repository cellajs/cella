// review:unreviewed

import { cn } from '~/utils/cn';
import { placeholderBlob } from '~/utils/placeholder-blob';
import { placeholderColorClass } from '~/utils/placeholder-color-class';

interface PlaceholderCoverProps {
  id: string;
  /** Draws for a page-wide strip, where a tile's shape would fill the frame. */
  wide?: boolean;
}

/** Fills its positioned parent with the default color of an entity and one blob in a shade of it. */
export function PlaceholderCover({ id, wide = false }: PlaceholderCoverProps) {
  const width = wide ? 760 : 250;
  const { path, lighter } = placeholderBlob(id, width);
  const colorClass = placeholderColorClass(id);
  const color = `var(${colorClass.replace('bg-', '--color-')})`;

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} 100`}
      preserveAspectRatio="xMidYMid slice"
      className={cn('absolute inset-0 size-full dark:brightness-60', colorClass)}
    >
      <path
        d={path}
        fill={lighter ? `oklch(from ${color} calc(l + 0.054) calc(c * 0.89) h)` : `oklch(from ${color} calc(l - 0.055) calc(c * 1.07) h)`}
      />
    </svg>
  );
}
