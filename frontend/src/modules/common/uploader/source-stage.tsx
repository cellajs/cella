// review:unreviewed

import type { ReactNode } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';

interface SourceStageProps {
  /** Drawn in a circle above the stage's text. */
  icon?: IconComponent;
  children: ReactNode;
  /** Under the stage, at the foot of a phone's screen. */
  controls?: ReactNode;
}

/** A source's view while the queue is empty: what it shows fills the dialog, and its controls sit under it. */
export function SourceStage({ icon: Icon, children, controls }: SourceStageProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="bg-muted flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-md p-6 text-center">
        {Icon && (
          <span className="bg-background flex size-12 items-center justify-center rounded-full border">
            <Icon className="size-5" />
          </span>
        )}
        {children}
      </div>
      {controls}
    </div>
  );
}
