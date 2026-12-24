// review:unreviewed

import { LoaderCircleIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { openPopConfirm } from '~/modules/common/confirm/popconfirm';
import type { IconComponent } from '~/modules/common/icons/types';
import { useInDrawer, useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { Button } from '~/modules/ui/button';
import { DrawerRowSeparator } from '~/modules/ui/drawer';
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from '~/modules/ui/dropdown-menu';
import { cn } from '~/utils/cn';

interface DropdownActionItemProps {
  onSelect?: () => void;
  icon?: IconComponent;
  children: ReactNode;
  variant?: 'default' | 'destructive';
  className?: string;
  closeOnSelect?: boolean;
  selected?: boolean;
  /** Selecting turns the menu into this confirmation, whose Cancel steps back. */
  confirm?: { title: ReactNode; content: ReactNode };
  loading?: boolean;
  disabled?: boolean;
  initialFocus?: boolean;
  /** Renders the row as this element, such as a `Link` for a row that navigates. */
  render?: ReactElement;
}

export function DropdownActionItem({
  onSelect,
  icon: Icon,
  children,
  variant = 'default',
  className,
  closeOnSelect = true,
  selected,
  confirm,
  loading,
  disabled,
  initialFocus,
  render,
}: DropdownActionItemProps) {
  const overlay = useOverlayClose();

  const handleSelect = confirm ? () => openPopConfirm(confirm) : onSelect;
  const closes = closeOnSelect && !confirm;
  const icon = loading ? <LoaderCircleIcon className="animate-spin" /> : Icon && <Icon />;

  if (overlay?.surface === 'drawer') {
    const select = () => {
      // A busy row is not natively `disabled`: it would lose the focus.
      if (loading) return;
      handleSelect?.();
      if (closes) overlay.close();
    };

    return (
      <Button
        variant="row"
        render={render}
        data-variant={variant}
        data-autofocus={initialFocus || undefined}
        aria-pressed={selected}
        aria-busy={loading || undefined}
        aria-disabled={loading || undefined}
        disabled={disabled}
        onClick={select}
        className={cn('data-[variant=destructive]:text-destructive', className)}
      >
        {icon}
        {children}
      </Button>
    );
  }

  return (
    <DropdownMenuItem
      render={render}
      // A spread, since an explicit `role={undefined}` would replace Base UI's own `menuitem`.
      {...(selected !== undefined && { role: 'menuitemradio', 'aria-checked': selected })}
      variant={variant}
      closeOnClick={closes}
      aria-busy={loading || undefined}
      disabled={loading || disabled}
      data-autofocus={initialFocus || undefined}
      onClick={handleSelect}
      className={className}
    >
      {icon}
      {children}
    </DropdownMenuItem>
  );
}

export function DropdownActionGroup({ label, children }: { label: string; children: ReactNode }) {
  const inDrawer = useInDrawer();

  if (inDrawer) {
    return (
      <div className="flex flex-col">
        <p className="group-label px-4.5 pt-2 pb-1 text-xs">{label}</p>
        {children}
      </div>
    );
  }

  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{label}</DropdownMenuLabel>
      {children}
    </DropdownMenuGroup>
  );
}

export function DropdownActionSeparator() {
  const inDrawer = useInDrawer();
  return inDrawer ? <DrawerRowSeparator /> : <DropdownMenuSeparator />;
}
