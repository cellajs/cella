import { CheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useInDropdownerDrawer } from '~/modules/common/dropdowner/drawer';
import type { IconComponent } from '~/modules/common/icons/types';
import { Button } from '~/modules/ui/button';
import { DropdownMenuCheckboxItem } from '~/modules/ui/dropdown-menu';

interface DropdownToggleItemProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon?: IconComponent;
  children: ReactNode;
}

/** Turns one setting on or off and keeps the menu open. */
export function DropdownToggleItem({ checked, onCheckedChange, icon: Icon, children }: DropdownToggleItemProps) {
  const inDrawer = useInDropdownerDrawer();

  if (inDrawer) {
    return (
      <Button variant="row" aria-pressed={checked} onClick={() => onCheckedChange(!checked)}>
        {Icon && <Icon />}
        <span className="min-w-0 grow truncate text-left">{children}</span>
        <CheckIcon className="text-success size-4 shrink-0 not-in-aria-pressed:invisible" />
      </Button>
    );
  }

  return (
    <DropdownMenuCheckboxItem checked={checked} onCheckedChange={onCheckedChange}>
      {Icon && <Icon />}
      {children}
    </DropdownMenuCheckboxItem>
  );
}
