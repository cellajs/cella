// review:unreviewed

import type { Control, FieldValues, Path } from 'react-hook-form';

export type BaseFormFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>;
  name: Path<TFieldValues>;
  disabled?: boolean;
} & ({ label: string; required?: boolean; description?: string } | { label?: never; required?: never; description?: never });
