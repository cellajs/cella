// review:unreviewed

import { motion } from 'motion/react';
import { CountBadge } from '~/modules/common/count-badge';
import type { IconComponent } from '~/modules/common/icons/types';
import { scaleInMotion } from '~/modules/common/motion-presets';
import { Button, type ButtonProps } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface TableBarButtonProps extends ButtonProps {
  icon: IconComponent;
  /** Translated text. */
  label: string;
  badge?: number;
}

export function TableBarButton({ icon: Icon, label, badge, className, ...props }: TableBarButtonProps) {
  return (
    <Button
      {...props}
      // The badge sits on the button's corner
      className={cn('relative', className)}
      render={<motion.button {...scaleInMotion} exit={{ scale: 0.6, opacity: 0 }} />}
    >
      <Icon />
      {label}

      {!!badge && <CountBadge count={badge} className="absolute -top-2 -right-2" />}
    </Button>
  );
}
