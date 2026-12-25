// review:unreviewed

import { CloudOffIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import { cn } from '~/utils/cn';

interface OfflineNoteProps {
  children: ReactNode;
  id?: string;
  className?: string;
}

/** A muted line on what waits for a connection, shown together with the offline badge. */
export function OfflineNote({ children, id, className }: OfflineNoteProps) {
  const shown = useOfflineShown();
  if (!shown) return null;

  return (
    <p id={id} className={cn('text-muted-foreground flex items-center gap-1.5 text-sm', className)}>
      <CloudOffIcon className="size-4 shrink-0" />
      {children}
    </p>
  );
}
