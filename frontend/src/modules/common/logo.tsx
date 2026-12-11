// review status:unreviewed

import { appConfig } from 'shared';
import { brand } from 'shared/config/brand.gen';
import { LogoMark, LogoText } from '~/modules/common/logo-art.gen';
import { cn } from '~/utils/cn';

// Heights in rem, shared by mark and text; the viewBoxes alone set their proportion.
const heights = { sm: 1.25, md: 1.75, lg: 2, xl: 2.25 } as const;

interface LogoProps {
  className?: string;
  size?: keyof typeof heights;
  /** Hover text and accessible name; null when the link around it has a tooltip. */
  title?: string | null;
}

/**
 * Recolours through `--logo-ink` on `className`, and the mark alone through `[&>svg:first-child]:[--logo-ink:…]`.
 * For the mark alone, or to place mark and text on a layout's columns, use `LogoMark` and `LogoText`.
 */
export function Logo({ className, size = 'md', title = appConfig.name }: LogoProps) {
  const labelProps = title ? { role: 'img', 'aria-label': title, title } : { 'aria-hidden': true };
  const height = heights[size];

  return (
    <span
      {...labelProps}
      className={cn('flex w-fit items-center', className)}
      style={{ height: `${height}rem`, columnGap: `${height * brand.lockupGap}rem` }}
    >
      <LogoMark className="aspect-square h-full shrink-0" />
      <LogoText className="h-full w-auto shrink-0" />
    </span>
  );
}
