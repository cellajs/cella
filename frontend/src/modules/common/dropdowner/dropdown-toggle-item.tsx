// review:unreviewed

import { CheckIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import type { IconComponent } from '~/modules/common/icons/types';
import { useInDrawer } from '~/modules/common/overlay/overlay-close';
import { DropdownMenuCheckboxItem } from '~/modules/ui/dropdown-menu';

interface DropdownToggleItemProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon?: IconComponent;
  children: ReactNode;
}

export function DropdownToggleItem({ checked, onCheckedChange, icon: Icon, children }: DropdownToggleItemProps) {
  const inDrawer = useInDrawer();

  if (inDrawer) {
    return (
      <DropdownActionItem icon={Icon} selected={checked} closeOnSelect={false} onSelect={() => onCheckedChange(!checked)}>
        <span className="min-w-0 grow truncate text-left">{children}</span>
        <CheckIcon className="text-success size-4 shrink-0 not-in-aria-pressed:invisible" />
      </DropdownActionItem>
    );
  }

  return (
    <DropdownMenuCheckboxItem checked={checked} onCheckedChange={onCheckedChange}>
      {Icon && <Icon className="text-muted-foreground" />}
      {children}
    </DropdownMenuCheckboxItem>
  );
}
