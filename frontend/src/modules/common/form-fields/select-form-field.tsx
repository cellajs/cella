// review:unreviewed

import { useId } from 'react';
import type { FieldValues } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ResponsiveSelect, type ResponsiveSelectProps } from '~/modules/common/form-fields/responsive-select';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';

type SelectFormFieldProps<TFieldValues extends FieldValues, TValue extends string> = BaseFormFieldProps<TFieldValues> &
  Omit<ResponsiveSelectProps<TValue>, 'value' | 'onChange' | 'disabled' | 'labelId' | 'aria-label' | 'aria-invalid'>;

export function SelectFormField<TFieldValues extends FieldValues, TValue extends string = string>({
  control,
  name,
  label,
  required,
  description,
  disabled,
  placeholder,
  ...selectProps
}: SelectFormFieldProps<TFieldValues, TValue>) {
  const { t } = useTranslation();
  const labelId = useId();

  return (
    <FormField
      control={control}
      name={name}
      render={({ field: { value, onChange }, fieldState: { invalid } }) => (
        <FormItem name={name} disabled={disabled}>
          {label && (
            <FormLabel id={labelId} help={description} required={required}>
              {label}
            </FormLabel>
          )}
          <ResponsiveSelect
            className="w-full"
            {...selectProps}
            value={value}
            onChange={onChange}
            placeholder={placeholder ?? (label ? t('c:select_resource', { resource: label }) : t('c:select'))}
            labelId={label && labelId}
            aria-invalid={invalid}
            disabled={disabled}
          />
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
