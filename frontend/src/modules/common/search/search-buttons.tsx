// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { ButtonProps } from '~/modules/ui/button';
import { CloseButton } from '~/modules/ui/close-button';
import { cn } from '~/utils/cn';

export function SearchClearButton({ className, ...props }: ButtonProps) {
  const { t } = useTranslation();

  return (
    <CloseButton
      aria-label={t('c:clear_resource', { resource: t('c:search') })}
      // Widens the tap target to 44px on touch without growing the X
      className={cn(
        'text-muted-foreground relative size-7 shrink-0 rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-2',
        className,
      )}
      // Keeps focus in the input, so typing can continue right after clearing
      onMouseDown={(event) => event.preventDefault()}
      {...props}
    />
  );
}

/** Needs a `group/recent` row: it shows on the row's hover, and always on devices without hover. */
export function SearchRecentRemoveButton({ onRemove, className }: { onRemove: () => void; className?: string }) {
  const { t } = useTranslation();

  return (
    <SearchClearButton
      aria-label={t('c:remove')}
      className={cn(
        'hover:bg-hover active:bg-hover size-6 rounded-sm opacity-0 group-hover/recent:opacity-100 focus-visible:opacity-100 max-sm:opacity-100 pointer-coarse:opacity-100',
        className,
      )}
      onClick={(event) => {
        event.stopPropagation();
        onRemove();
      }}
    />
  );
}

export function SearchCloseButton({ className, ...props }: ButtonProps) {
  return <CloseButton size="icon-sm" className={cn('shrink-0 rounded-full', className)} {...props} />;
}
