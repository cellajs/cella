import { appConfig } from 'shared';
import { brand } from 'shared/config/brand.gen';
import { LogoMark, LogoText } from '~/modules/common/logo-art.gen';
import { cn } from '~/utils/cn';

// Heights in rem, which mark and text share: the viewBoxes alone set their proportion, and `brand.lockupGap` of it parts them.
const heights = { sm: 1.25, md: 1.75, lg: 2, xl: 2.25 } as const;

interface LogoProps {
  className?: string;
  size?: keyof typeof heights;
  iconColor?: string;
  textColor?: string;
  /** Hover text and accessible name; null when the link around it has a tooltip. */
  title?: string | null;
}

/** The app's mark and text side by side. For the mark alone, or to place the two on a layout's columns, use `LogoMark` and `LogoText`. */
export function Logo({ className, size = 'md', iconColor, textColor, title = appConfig.name }: LogoProps) {
  const labelProps = title ? { role: 'img', 'aria-label': title, title } : { 'aria-hidden': true };
  const height = heights[size];

  return (
    <span
      {...labelProps}
      className={cn('flex w-fit items-center', className)}
      style={{ height: `${height}rem`, columnGap: `${height * brand.lockupGap}rem` }}
    >
      <LogoMark color={iconColor} className="aspect-square h-full shrink-0" />
      <LogoText color={textColor} className="h-full w-auto shrink-0" />
    </span>
  );
}
