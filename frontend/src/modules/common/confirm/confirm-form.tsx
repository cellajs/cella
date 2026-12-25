// review:unreviewed

import { ChevronLeftIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import type { IconComponent } from '~/modules/common/icons/types';
import { OfflineNote } from '~/modules/common/offline-note';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { DrawerRowGroup, DrawerRowSeparator } from '~/modules/ui/drawer';
import { cn } from '~/utils/cn';

export interface ConfirmFormProps {
  label: string;
  cancelLabel?: string;
  onConfirm: () => void;
  /** Defaults to going back to the menu this form replaced, else closing the overlay. */
  onCancel?: () => void;
  loading?: boolean;
  /** For a write that queues offline; by default an offline press is rejected with a toast. */
  allowOffline?: boolean;
  /** `destructive` also starts focus on Cancel. */
  variant?: 'default' | 'destructive';
  icon?: IconComponent;
}

// A press this soon after the confirmation appeared was aimed at the menu item it replaced
const armDelayMs = 300;

/**
 * The confirmation every confirm host renders. Pick the host by where the act starts:
 * - `openConfirm`: a button with no menu of its own.
 * - `openPopConfirm` or `DropdownActionItem`'s `confirm`: inside an open menu.
 * - `openDeleteDialog`: a selection bar.
 * - `dialoger.create`: an account-level act that needs room or hooks.
 * - `TileConfirm`: inline in a tile.
 */
export function ConfirmForm({
  label,
  cancelLabel: passedCancelLabel,
  onConfirm,
  onCancel,
  loading,
  allowOffline,
  variant = 'default',
  icon: Icon,
}: ConfirmFormProps) {
  const { t } = useTranslation();
  const cancelLabel = passedCancelLabel ?? t('c:cancel');
  const isOnline = useOnlineManager();
  const overlay = useOverlayClose();
  const surface = overlay?.surface;
  const [shownAt] = useState(() => performance.now());

  const handleCancel = onCancel ?? overlay?.back;
  const cancelFirst = variant === 'destructive';

  if (surface !== 'menu' && surface !== 'drawer') {
    return (
      <div className="flex flex-col gap-2 in-data-dock:justify-center sm:flex-row">
        <SubmitButton
          variant={variant}
          icon={Icon && <Icon />}
          allowOffline={allowOffline}
          data-autofocus={!cancelFirst || undefined}
          onClick={onConfirm}
          loading={loading}
        >
          {label}
        </SubmitButton>
        <Button type="reset" variant="secondary" data-autofocus={cancelFirst || undefined} onClick={handleCancel}>
          {cancelLabel}
        </Button>
      </div>
    );
  }

  const offline = !allowOffline && !isOnline;
  const CancelIcon = overlay?.canGoBack ? ChevronLeftIcon : XIcon;

  const confirm = () => {
    if (performance.now() - shownAt < armDelayMs) return;
    if (offline) return toastOffline();
    onConfirm();
  };

  const inDrawer = surface === 'drawer';
  const rows = (
    <>
      <DropdownActionItem
        icon={Icon}
        variant={variant}
        loading={loading}
        closeOnSelect={false}
        initialFocus={!cancelFirst}
        onSelect={confirm}
        className={cn(inDrawer && !cancelFirst && 'font-medium')}
      >
        {label}
      </DropdownActionItem>
      {inDrawer && <DrawerRowSeparator />}
      <DropdownActionItem icon={CancelIcon} closeOnSelect={false} initialFocus={cancelFirst} onSelect={handleCancel}>
        {cancelLabel}
      </DropdownActionItem>
      {offline && <OfflineNote className={inDrawer ? 'px-4.5 py-2' : 'px-2 py-1.5 text-xs'}>{t('c:offline.act')}</OfflineNote>}
    </>
  );

  return inDrawer ? <DrawerRowGroup>{rows}</DrawerRowGroup> : rows;
}
