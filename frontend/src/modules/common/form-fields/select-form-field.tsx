// review:unreviewed

import { useId } from 'react';
import type { FieldValues } from 'react-hook-form';
import { ResponsiveSelect } from '~/modules/common/form-fields/responsive-select';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';

type SelectFormFieldProps<TFieldValues extends FieldValues> = BaseFormFieldProps<TFieldValues> & {
  options: { value: string; label: string }[];
};

export function SelectFormField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  disabled,
  options,
}: SelectFormFieldProps<TFieldValues>) {
  const labelId = useId();

  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem name={name}>
          <FormLabel id={labelId} help={description} required={required}>
            {label}
          </FormLabel>
          {/* The label names the phone's drawer */}
          <ResponsiveSelect
            options={options}
            value={field.value}
            onChange={field.onChange}
            placeholder={label}
            labelId={labelId}
            disabled={disabled}
            className="w-full"
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
