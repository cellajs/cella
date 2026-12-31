// review:unreviewed

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import type { RenderEditCellProps } from '~/modules/common/data-grid/types';
import { SelectDrawer, type SelectDrawerOption } from '~/modules/common/form-fields/select-drawer';
import { NamedText } from '~/modules/common/named-text';
import { Combobox, ComboboxItem, ComboboxItemIndicator, ComboboxList } from '~/modules/ui/combobox';
import { Popover, PopoverContent } from '~/modules/ui/popover';

/** No outside-click commit: a click in the portaled popover would commit the edit twice. */
export const enumSelectEditorOptions = { editorType: 'select', commitOnOutsideClick: false, displayCellContent: true } as const;

/** A second click this soon after the first belongs to a double click, which leaves the list open. */
const doubleClickMs = 500;

interface EnumSelectProps<TRow, TValue extends string> extends Pick<RenderEditCellProps<TRow>, 'column' | 'onRowChange' | 'onClose'> {
  row: TRow;
  options: readonly TValue[];
  renderOption: (value: TValue) => ReactNode;
  currentValue: TValue;
  setValue: (row: TRow, value: TValue) => TRow;
}

/** Pair the column with `enumSelectEditorOptions`. */
export function RenderEnumSelect<TRow extends { id: string; name?: string | null }, TValue extends string>({
  row,
  column,
  options,
  onRowChange,
  onClose,
  renderOption,
  currentValue,
  setValue,
}: EnumSelectProps<TRow, TValue>) {
  // Resolved once the probe mounts: base-ui accepts a `null` anchor and repositions once it is set.
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [openedAt] = useState(() => performance.now());
  const isMobile = useBreakpointBelow('sm');

  const resolveAnchor = (probe: HTMLSpanElement | null) => {
    if (probe) setAnchor(probe.closest<HTMLElement>('[role="gridcell"]') ?? probe);
  };

  // `EditCell` passes the commit to the grid, which flushes it and restores focus to the cell.
  const handleSelect = (value: TValue) => onRowChange(setValue(row, value), true);

  // ESC, outside click, drawer swipe → exit edit mode without committing.
  const handleOpenChange = (open: boolean, details?: { reason: string }) => {
    if (open || (details?.reason !== 'escape-key' && performance.now() - openedAt < doubleClickMs)) return;
    onClose();
  };

  const normalized: SelectDrawerOption<TValue>[] = options.map((value) => ({ value, label: renderOption(value) }));

  if (isMobile) {
    // The sheet covers the row, so it states the row it edits
    const lead =
      row.name && typeof column.name === 'string' ? (
        <NamedText i18nKey="c:change_field.text" name={row.name} values={{ field: column.name }} />
      ) : undefined;

    return (
      <SelectDrawer
        open
        onOpenChange={handleOpenChange}
        title={column.name}
        lead={lead}
        options={normalized}
        selected={[currentValue]}
        onSelect={handleSelect}
      />
    );
  }

  return (
    <>
      <span ref={resolveAnchor} aria-hidden className="hidden" />
      <Popover open onOpenChange={handleOpenChange}>
        <PopoverContent
          anchor={anchor}
          align="start"
          positionerClassName="z-301"
          className="p-0"
          // Skips focus return to the replaced anchor cell; the grid focuses the new cell instance.
          finalFocus={false}
          style={{ width: 220 }}
        >
          <EnumSelectMenu currentValue={currentValue} options={normalized} onSelect={handleSelect} />
        </PopoverContent>
      </Popover>
    </>
  );
}

interface EnumSelectMenuProps<TValue extends string> {
  currentValue: TValue;
  options: SelectDrawerOption<TValue>[];
  onSelect: (value: TValue) => void;
}

function EnumSelectMenu<TValue extends string>({ currentValue, options, onSelect }: EnumSelectMenuProps<TValue>) {
  // The Popover does not auto-focus a child, so the listbox is focused for arrow and typeahead keys.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => listRef.current?.focus({ preventScroll: true }), []);

  return (
    <Combobox<TValue>
      inline
      openOnInputClick={false}
      items={options.map((o) => o.value)}
      value={currentValue}
      onValueChange={(value) => {
        if (value != null) onSelect(value);
      }}
    >
      <ComboboxList ref={listRef} className="rounded-lg p-1 outline-hidden">
        {options.map((opt) => (
          <ComboboxItem key={opt.value} value={opt.value} className="flex items-center gap-2">
            <span className="text-foreground flex-1">{opt.label}</span>
            <ComboboxItemIndicator />
          </ComboboxItem>
        ))}
      </ComboboxList>
    </Combobox>
  );
}
