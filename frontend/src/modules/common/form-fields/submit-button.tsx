// review:unreviewed

import { LoaderCircleIcon } from 'lucide-react';
import type { MouseEventHandler, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { OfflineNote } from '~/modules/common/offline-note';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Button, type ButtonProps } from '~/modules/ui/button';

interface SubmitButtonProps extends Omit<ButtonProps, 'type'> {
  allowOffline?: boolean;
  icon?: ReactNode;
}

export function SubmitButton({ onClick, children, allowOffline, loading, disabled, icon, ...props }: SubmitButtonProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();

  const waitsOffline = !allowOffline && !isOnline;

  const handleClick: MouseEventHandler<HTMLButtonElement> = (event) => {
    // With `icon`, `Button` is not `loading`: this handler rejects the busy click.
    if (loading) return event.preventDefault();
    if (waitsOffline) {
      event.preventDefault();
      return toastOffline();
    }
    onClick?.(event);
  };

  const leadingIcon = icon && loading ? <LoaderCircleIcon className="animate-spin" /> : icon;

  return (
    <>
      <Button
        type="submit"
        onClick={handleClick}
        disabled={disabled}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        loading={!icon && loading}
        {...props}
      >
        {leadingIcon}
        {children}
      </Button>
      {/* Ordered last in the parent's row: after Cancel, and on a line of its own where the row wraps */}
      {waitsOffline && !disabled && <OfflineNote className="order-last">{t('c:offline.act')}</OfflineNote>}
    </>
  );
}
