// review status:unreviewed

import { ChevronDownIcon } from 'lucide-react';
import type { ComponentProps } from 'react';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

export function InputTriggerButton({ className, children, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button variant="input" className={cn('justify-between font-normal', className)} {...props}>
      {children}
      <ChevronDownIcon className="text-muted-foreground shrink-0" />
    </Button>
  );
}
