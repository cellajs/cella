// review:unreviewed

import { ExpandIcon, ShrinkIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useBodyClass } from '~/hooks/use-body-class';
import { isEmbedded } from '~/lib/embedded-context';
import { requestDisplayMode, useEmbeddedFrameStore } from '~/lib/embedded-frame';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { uiStore, useUIStore } from '~/modules/common/ui-store';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface FocusViewContainerProps {
  children: ReactNode;
  className?: string;
}

export function FocusViewToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const focusView = useUIStore((state) => state.focusView);

  const platformFocuses = useEmbeddedFrameStore((state) => state.displayModes.includes('fullscreen'));

  const toggleFocusView = async () => {
    // In a frame the platform hides what is around it, and may not
    const mode = focusView ? 'inline' : 'fullscreen';
    if (isEmbedded && (await requestDisplayMode(mode)) !== mode) return;
    toaster.success(focusView ? t('c:left_focus') : t('c:entered_focus'));
    uiStore.getState().setFocusView(!focusView);
    sheeter.getState().removeAll();
    window.scrollTo(0, 0);
  };

  if (isEmbedded && !platformFocuses) return null;

  return (
    <TooltipButton toolTipContent={focusView ? t('c:leave_focus_view') : t('c:focus_view')} className="max-lg:hidden">
      <Button variant="outline" className={cn('flex', className)} onClick={toggleFocusView}>
        {focusView ? <ShrinkIcon /> : <ExpandIcon />}
      </Button>
    </TooltipButton>
  );
}

/** Focus view hides the rest of its `.focus-view-scope`; chrome outside the scope opts in with `focus-view:hidden`. */
export function FocusViewContainer({ children, className }: FocusViewContainerProps) {
  const focusView = useUIStore((state) => state.focusView);

  useBodyClass({ 'focus-view': focusView });

  return (
    <div
      className={cn(
        'focus-view-container container flex min-h-svh flex-col gap-2 pt-3',
        className,
        focusView && 'min-h-full w-full max-w-none min-w-full',
      )}
    >
      {children}
    </div>
  );
}
