// review:unreviewed

import type { ReactNode } from 'react';
import type { Control, FieldValues, Path } from 'react-hook-form';

export type BaseFormFieldProps<TFieldValues extends FieldValues> = {
  control: Control<TFieldValues>;
  name: Path<TFieldValues>;
  disabled?: boolean;
} & ({ label: string; required?: boolean; description?: ReactNode } | { label?: never; required?: never; description?: never });
