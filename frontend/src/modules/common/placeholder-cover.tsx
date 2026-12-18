// review:unreviewed

import { cn } from '~/utils/cn';
import { placeholderColorClass } from '~/utils/placeholder-color-class';

/** Seeds on the whole text: ids made in the same second differ in a few characters. */
function randomFrom(text: string) {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const outlinePoints = 10;

/**
 * One organic shape that leaves a frame of `width` by 100 on its left or right, the same for an id on every call.
 * `lighter` is whether it is drawn lighter than the color behind it.
 */
function placeholderBlob(id: string, width: number) {
  const random = randomFrom(id);
  const between = (min: number, max: number) => min + random() * (max - min);

  const side = random() < 0.5 ? -1 : 1;
  const radius = between(60, 72);
  const stretch = 1 + Math.min(width / 100 - 1, 4) * 0.4;
  // Two slow swells around a circle keep every edge round
  const [phase2, phase3, swell2, swell3] = [between(0, 6.3), between(0, 6.3), between(0.12, 0.2), between(0.09, 0.17)];
  const centerX = width * (0.5 + side * between(0.31, 0.41));
  const centerY = between(16, 50);

  const pointAt = (index: number) => {
    const angle = (index * 2 * Math.PI) / outlinePoints;
    const reach = radius * (1 + swell2 * Math.cos(2 * angle + phase2) + swell3 * Math.cos(3 * angle + phase3));
    return { x: centerX + Math.cos(angle) * reach * stretch, y: centerY + Math.sin(angle) * reach };
  };

  const start = pointAt(0);
  let path = `M${start.x.toFixed(1)} ${start.y.toFixed(1)}`;
  for (let i = 0; i < outlinePoints; i++) {
    const [before, from, to, after] = [pointAt(i - 1), pointAt(i), pointAt(i + 1), pointAt(i + 2)];
    const curve = [
      from.x + (to.x - before.x) / 5.4,
      from.y + (to.y - before.y) / 5.4,
      to.x - (after.x - from.x) / 5.4,
      to.y - (after.y - from.y) / 5.4,
      to.x,
      to.y,
    ];
    path += `C${curve.map((value) => value.toFixed(1)).join(' ')}`;
  }
  return { path: `${path}z`, lighter: random() < 0.55 };
}

interface PlaceholderCoverProps {
  id: string;
  wide?: boolean;
}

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
