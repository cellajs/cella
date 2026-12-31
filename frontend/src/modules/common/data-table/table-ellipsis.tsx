// review:unreviewed

import { EllipsisVerticalIcon } from 'lucide-react';
import { Fragment, type ReactNode, type RefObject, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { EntityType } from 'shared';
import { DropdownActionItem, DropdownActionSeparator } from '~/modules/common/dropdowner/dropdown-action-item';
import { DropdownCopyItem } from '~/modules/common/dropdowner/dropdown-copy-item';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerTriggerIcon } from '~/modules/common/dropdowner/trigger-icon';
import type { IconComponent } from '~/modules/common/icons/types';
import { NamedText } from '~/modules/common/named-text';
import { Button } from '~/modules/ui/button';

export type EllipsisOption<T> = {
  label: string;
  icon: IconComponent;
  variant?: 'default' | 'destructive';
} & (
  | { onSelect: (row: T, triggerRef: RefObject<HTMLButtonElement | null>) => void }
  /** The key of the column whose cell in this row turns into its editor. */
  | { editColumn: string }
  /** The menu turns into this confirmation; its Cancel steps back to the menu. */
  | { confirm: (row: T) => { title: ReactNode; content: ReactNode } }
  /** The text the row copies: the menu closes and its trigger says `copied`, or "Copied" without one. */
  | { copy: (row: T) => string; copied?: (row: T) => string }
);

/** A row with a `name` and an `entityType` is named above the mobile drawer's rows. */
export interface EllipsisRow {
  id: string;
  name?: string | null;
  entityType?: EntityType;
}

interface TableEllipsisProps<T> {
  row: T;
  tabIndex: number;
  options: EllipsisOption<T>[];
  editCell?: (columnKey: string) => void;
}

export function TableEllipsis<T extends EllipsisRow>({ row, tabIndex, options, editCell }: TableEllipsisProps<T>) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const select = (option: EllipsisOption<T>) => {
    if ('onSelect' in option) option.onSelect(row, triggerRef);
    if ('editColumn' in option) editCell?.(option.editColumn);
  };

  const openDropdown = () => {
    if (!triggerRef.current) return;

    const lead =
      row.name && row.entityType ? (
        <NamedText i18nKey="c:resource_named" name={row.name} values={{ resource: t(`c:${row.entityType}`) }} />
      ) : undefined;

    dropdowner.getState().create(
      options.map((option, index) => (
        <Fragment key={option.label}>
          {option.variant === 'destructive' && index > 0 && options[index - 1].variant !== 'destructive' && <DropdownActionSeparator />}
          {'copy' in option ? (
            <DropdownCopyItem icon={option.icon} value={option.copy(row)} doneText={option.copied?.(row) ?? t('c:copied')}>
              {option.label}
            </DropdownCopyItem>
          ) : (
            <DropdownActionItem
              icon={option.icon}
              variant={option.variant}
              confirm={'confirm' in option ? option.confirm(row) : undefined}
              onSelect={() => select(option)}
            >
              {option.label}
            </DropdownActionItem>
          )}
        </Fragment>
      )),
      { id: `row-dropdown-${row.id}`, triggerRef, align: 'end', kind: 'menu', lead },
    );
  };

  return (
    <Button
      ref={triggerRef}
      variant="cell"
      size="cell"
      tabIndex={tabIndex}
      className="justify-center"
      aria-label={row.name ? `${row.name}: ${t('c:actions')}` : t('c:actions')}
      onClick={openDropdown}
    >
      <DropdownerTriggerIcon icon={EllipsisVerticalIcon} />
    </Button>
  );
}
