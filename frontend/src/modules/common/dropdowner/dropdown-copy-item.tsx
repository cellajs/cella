// review:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { toaster } from '~/modules/common/toaster/toaster';

interface DropdownCopyItemProps {
  value: string;
  icon: IconComponent;
  children: ReactNode;
}

/** @public The done tip on the trigger announces the copy: `useCopyToClipboard` would announce it a second time. */
export function DropdownCopyItem({ value, icon, children }: DropdownCopyItemProps) {
  const { t } = useTranslation();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      toaster.error(t('c:copy_failed'));
      return;
    }
    dropdowner.getState().complete(t('c:copied'));
  };

  return (
    <DropdownActionItem icon={icon} closeOnSelect={false} onSelect={() => void copy()}>
      {children}
    </DropdownActionItem>
  );
}
