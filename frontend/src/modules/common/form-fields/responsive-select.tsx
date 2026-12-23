// review:unreviewed

import { Fragment, type ReactNode, useId, useState } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { InputTriggerButton } from '~/modules/common/form-fields/input-trigger-button';
import { groupRuns, SelectDrawer } from '~/modules/common/form-fields/select-drawer';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from '~/modules/ui/select';
import { cn } from '~/utils/cn';

interface ResponsiveSelectOption<TValue extends string = string> {
  value: TValue;
  label: string;
  icon?: ReactNode;
  /** The label's language, when it differs from the page's. */
  lang?: string;
  /** Items the option would show. */
  count?: number;
  group?: string;
}

const labelOf = (option: ResponsiveSelectOption) => (option.lang ? <span lang={option.lang}>{option.label}</span> : option.label);

const optionRow = (option: ResponsiveSelectOption) => (
  <span className="flex items-center gap-2">
    {option.icon}
    {labelOf(option)}
    {option.count !== undefined && <span className="text-muted-foreground text-xs tabular-nums">{option.count}</span>}
  </span>
);

const selectItem = (option: ResponsiveSelectOption) => (
  <SelectItem key={option.value} value={option.value} label={option.label}>
    {optionRow(option)}
  </SelectItem>
);

export interface ResponsiveSelectProps<TValue extends string> {
  options: ResponsiveSelectOption<TValue>[];
  value?: TValue;
  onChange: (value: TValue) => void;
  placeholder?: string;
  /** The id of the label that labels the phone's trigger ahead of its choice: Base UI's `Field` labels only the select. */
  labelId?: string;
  /** Labels a select without a visible label. */
  'aria-label'?: string;
  /** Marks the phone's trigger: Base UI's `Field` marks only the select. */
  'aria-invalid'?: boolean;
  disabled?: boolean;
  className?: string;
}

export function ResponsiveSelect<TValue extends string>({
  options,
  value,
  onChange,
  placeholder,
  labelId,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  disabled = false,
  className,
}: ResponsiveSelectProps<TValue>) {
  const isMobile = useBreakpointBelow('sm');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const triggerId = useId();

  const selectedOption = options.find((option) => option.value === value);
  // One child: the trigger's justify-between would set an icon apart from its label.
  const triggerContent = selectedOption ? (
    <span className="flex min-w-0 items-center gap-2">
      {selectedOption.icon}
      <span className="truncate">{labelOf(selectedOption)}</span>
    </span>
  ) : (
    <span className="text-muted-foreground truncate">{placeholder}</span>
  );

  if (isMobile) {
    return (
      <>
        <InputTriggerButton
          id={triggerId}
          aria-labelledby={labelId ? `${labelId} ${triggerId}` : undefined}
          aria-label={ariaLabel && selectedOption ? `${ariaLabel}: ${selectedOption.label}` : ariaLabel}
          aria-invalid={ariaInvalid}
          disabled={disabled}
          className={className}
          onClick={() => setDrawerOpen(true)}
        >
          {triggerContent}
        </InputTriggerButton>

        <SelectDrawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={ariaLabel ?? placeholder}
          titleHidden
          options={options.map((option) => ({ value: option.value, label: optionRow(option), group: option.group }))}
          selected={value === undefined ? [] : [value]}
          onSelect={(next) => {
            onChange(next);
            setDrawerOpen(false);
          }}
        />
      </>
    );
  }

  return (
    <Select value={value ?? null} onValueChange={onChange}>
      <SelectTrigger disabled={disabled} aria-label={ariaLabel} className={cn('w-auto', className)}>
        {triggerContent}
      </SelectTrigger>
      <SelectContent align="end" className="min-w-52">
        {groupRuns(options).map((run) =>
          run.group === undefined ? (
            <Fragment key={run.options[0].value}>{run.options.map(selectItem)}</Fragment>
          ) : (
            <SelectGroup key={run.group}>
              <SelectLabel>{run.group}</SelectLabel>
              {run.options.map(selectItem)}
            </SelectGroup>
          ),
        )}
      </SelectContent>
    </Select>
  );
}
