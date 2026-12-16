// review:unreviewed

import type { FieldValues } from 'react-hook-form';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { Input } from '~/modules/ui/input';
import { Textarea } from '~/modules/ui/textarea';
import { cn } from '~/utils/cn';

type InputFormFieldProps<TFieldValues extends FieldValues> = BaseFormFieldProps<TFieldValues> & {
  type?: Parameters<typeof Input>[0]['type'] | 'textarea';
  placeholder?: string;
  autoFocus?: boolean;
  inputClassName?: string;
  autoComplete?: string;
};

export function InputFormField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  disabled,
  type = 'text',
  placeholder,
  autoFocus,
  inputClassName,
  autoComplete = 'off',
}: InputFormFieldProps<TFieldValues>) {
  const InputComponent = type === 'textarea' ? Textarea : Input;

  return (
    <FormField
      control={control}
      name={name}
      render={({ field: { value: formFieldValue, ...rest } }) => (
        <FormItem name={name} disabled={disabled}>
          {label && (
            <FormLabel help={description} required={required}>
              {label}
            </FormLabel>
          )}
          <FormControl>
            <InputComponent
              className={cn(type === 'textarea' && 'resize-none', inputClassName)}
              {...{ placeholder, autoComplete, autoFocus }}
              value={formFieldValue || ''}
              {...(type !== 'textarea' && { type })}
              {...rest}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
