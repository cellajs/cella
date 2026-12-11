// review status:unreviewed

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { useDropdownerSurface } from '~/modules/common/dropdowner/surface';
import { dropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import { NamedText } from '~/modules/common/named-text';
import { DrawerLead, DrawerRowGroup } from '~/modules/ui/drawer';
import { DropdownMenuGroup, DropdownMenuLabel } from '~/modules/ui/dropdown-menu';

interface PopConfirmProps {
  children: ReactNode;
  /** A `NamedText` when the title names what the action hits. */
  title: ReactNode;
}

export function PopConfirm({ children, title }: PopConfirmProps) {
  const surface = useDropdownerSurface();

  if (surface === 'menu') {
    return (
      // contain-inline-size keeps a long question from widening the popup past its min-width
      <DropdownMenuGroup className="min-w-80 contain-inline-size">
        <DropdownMenuLabel className="text-foreground py-2 text-sm font-normal text-balance">{title}</DropdownMenuLabel>
        {children}
      </DropdownMenuGroup>
    );
  }

  if (surface === 'drawer') {
    return (
      // This lead sits where the menu's lead sits: the swap to the confirmation changes only the lead's sentence
      <div className="flex flex-col gap-2">
        <DrawerLead>{title}</DrawerLead>
        <DrawerRowGroup>{children}</DrawerRowGroup>
      </div>
    );
  }

  return (
    <div className="flex w-max max-w-80 flex-col gap-3 p-3">
      <p className="text-sm text-balance">{title}</p>
      {children}
    </div>
  );
}

interface DeleteQuestionProps {
  resource: TKey;
  name: string;
}

export function DeleteQuestion({ resource, name }: DeleteQuestionProps) {
  const { t } = useTranslation();
  return <NamedText i18nKey="c:confirm.delete_resource" name={name} values={{ resource: t(resource) }} />;
}

/** Turns the open menu into a confirmation, whose Cancel steps back to the menu. */
export function openPopConfirm(title: ReactNode, children: ReactNode) {
  dropdowner.getState().push(<PopConfirm title={title}>{children}</PopConfirm>);
}
