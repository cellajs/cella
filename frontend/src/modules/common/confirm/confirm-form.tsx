// review:unreviewed

import { ChevronLeftIcon, LoaderCircleIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { TKey } from '~/lib/i18n-locales';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import type { IconComponent } from '~/modules/common/icons/types';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { DrawerRowGroup, DrawerRowSeparator } from '~/modules/ui/drawer';

export interface ConfirmFormProps {
  /** Translated. */
  label: string;
  onConfirm: () => void;
  /** Defaults to going back to the menu this form replaced, else closing the overlay. */
  onCancel?: () => void;
  pending: boolean;
  /** For a write that queues offline; by default an offline press is refused with a toast. */
  allowOffline?: boolean;
  /** `destructive` also starts focus on Cancel. */
  variant?: 'default' | 'destructive';
  icon?: IconComponent;
  cancelLabel?: TKey;
}

// A press this soon after the confirmation appeared was aimed at the menu item it replaced
const armDelay = 300;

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
  onConfirm,
  onCancel,
  pending,
  allowOffline,
  variant = 'default',
  icon: Icon,
  cancelLabel = 'c:cancel',
}: ConfirmFormProps) {
  const { t } = useTranslation();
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
          loading={pending}
        >
          {label}
        </SubmitButton>
        <Button type="reset" variant="secondary" data-autofocus={cancelFirst || undefined} onClick={handleCancel}>
          {t(cancelLabel)}
        </Button>
      </div>
    );
  }

  const offline = !allowOffline && !isOnline;
  const ActIcon = offline ? TriangleAlertIcon : Icon;
  const CancelIcon = overlay?.canGoBack ? ChevronLeftIcon : XIcon;

  const confirm = () => {
    if (performance.now() - shownAt < armDelay) return;
    if (offline) return toastOffline();
    onConfirm();
  };

  if (surface === 'drawer') {
    return (
      <DrawerRowGroup>
        <Button
          variant="row"
          data-autofocus={!cancelFirst || undefined}
          aria-busy={pending || undefined}
          disabled={pending}
          onClick={confirm}
          className={cancelFirst ? 'text-destructive' : 'font-medium'}
        >
          {pending ? <LoaderCircleIcon className="animate-spin" /> : ActIcon && <ActIcon />}
          {label}
        </Button>
        <DrawerRowSeparator />
        <Button variant="row" data-autofocus={cancelFirst || undefined} onClick={handleCancel}>
          <CancelIcon />
          {t(cancelLabel)}
        </Button>
      </DrawerRowGroup>
    );
  }

  return (
    <>
      <DropdownActionItem icon={ActIcon} variant={variant} loading={pending} closeOnSelect={false} initialFocus={!cancelFirst} onSelect={confirm}>
        {label}
      </DropdownActionItem>
      <DropdownActionItem icon={CancelIcon} closeOnSelect={false} initialFocus={cancelFirst} onSelect={handleCancel}>
        {t(cancelLabel)}
      </DropdownActionItem>
    </>
  );
}
