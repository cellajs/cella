// review:unreviewed

import type { ComponentProps } from 'react';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface PictureControlButtonProps extends ComponentProps<typeof Button> {
  /** The button's name, shown as its tooltip. */
  label: string;
}

/**
 * A button of a `ButtonGroup` under a picture, as the viewer's zoom and the annotator's tools: 36 px, 44 px under a finger,
 * which a narrow phone makes no narrower than 28 px.
 */
export function PictureControlButton({ label, className, ...props }: PictureControlButtonProps) {
  return (
    <TooltipButton toolTipContent={label} side="top">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={label}
        className={cn('shrink-0 pointer-coarse:size-11 pointer-coarse:min-w-7 pointer-coarse:shrink', className)}
        {...props}
      />
    </TooltipButton>
  );
}
