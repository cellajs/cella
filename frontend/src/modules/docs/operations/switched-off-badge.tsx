// review status:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { type ConfigSwitch, isSwitchOn } from 'shared';
import { Badge } from '~/modules/ui/badge';
import { cn } from '~/utils/cn';

/** True when the operation's config switch is off in this app: the API refuses it, but the docs still list it. */
export const isSwitchedOff = (enabledBy?: ConfigSwitch) => !!enabledBy && !isSwitchOn(enabledBy);

export function SwitchedOffBadge({ enabledBy, className }: { enabledBy?: ConfigSwitch; className?: string }) {
  const { t } = useTranslation();
  if (!isSwitchedOff(enabledBy)) return null;

  return (
    <Badge variant="outline" className={cn('text-muted-foreground', className)}>
      {t('c:docs.switched_off')}
    </Badge>
  );
}

export function StruckText({ struck, children }: { struck: boolean; children: ReactNode }) {
  return <span className={cn(struck && 'text-muted-foreground line-through')}>{children}</span>;
}
