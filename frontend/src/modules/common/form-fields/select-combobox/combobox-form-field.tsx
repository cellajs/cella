// review:unreviewed

import type { FieldValues } from 'react-hook-form';
import { type ComboboxOption, ComboboxSelect, type ComboboxSelectProps } from '~/modules/common/form-fields/select-combobox/combobox-select';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';

type ComboboxFormFieldProps<TFieldValues extends FieldValues, TOption extends ComboboxOption> = BaseFormFieldProps<TFieldValues> &
  Omit<ComboboxSelectProps<TOption>, 'value' | 'onChange' | 'disabled'> & {
    /** Runs after the field takes the picked value, an empty string once cleared. */
    onSelect?: (value: string) => void;
  };

export function ComboboxFormField<TFieldValues extends FieldValues, TOption extends ComboboxOption = ComboboxOption>({
  control,
  name,
  label,
  required,
  description,
  disabled,
  onSelect,
  ...comboboxProps
}: ComboboxFormFieldProps<TFieldValues, TOption>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field: { value, onChange } }) => (
        <FormItem name={name} disabled={disabled}>
          {label && (
            <FormLabel help={description} required={required}>
              {label}
            </FormLabel>
          )}
          <ComboboxSelect
            {...comboboxProps}
            value={value}
            onChange={(nextValue) => {
              onChange(nextValue);
              onSelect?.(nextValue);
            }}
            disabled={disabled}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
