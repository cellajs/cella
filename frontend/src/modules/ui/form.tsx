// review:reviewed by:flipvanhaaren (2026-12-16, b4fad072)

import { Field } from '@base-ui/react/field';
import { type ComponentProps, createContext, type ReactElement, type ReactNode, use } from 'react';
import type { ControllerFieldState, ControllerProps, FieldPath, FieldValues } from 'react-hook-form';
import { Controller } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { isTKey } from '~/lib/i18n-locales';
import { HelpText } from '~/modules/ui/help-toggle';
import { cn } from '~/utils/cn';

const FieldStateContext = createContext<ControllerFieldState>({ invalid: false, isDirty: false, isTouched: false, isValidating: false });

const useFieldState = () => use(FieldStateContext);

export function FormField<TFieldValues extends FieldValues = FieldValues, TName extends FieldPath<TFieldValues> = FieldPath<TFieldValues>>({
  render,
  ...props
}: ControllerProps<TFieldValues, TName>) {
  return (
    <Controller {...props} render={(renderProps) => <FieldStateContext value={renderProps.fieldState}>{render(renderProps)}</FieldStateContext>} />
  );
}

/** Pass `name` when the control renders no input with that name: a rejected submit otherwise also toasts its error. */
export function FormItem({ className, name, ...props }: Omit<ComponentProps<'div'>, 'name'> & { name?: string; disabled?: boolean }) {
  const { invalid, isDirty, isTouched } = useFieldState();

  return (
    <Field.Root
      data-slot="form-item"
      name={name}
      id={name ? `${name.toLowerCase()}-form-item-container` : undefined}
      invalid={invalid}
      dirty={isDirty}
      touched={isTouched}
      className={cn('flex flex-col gap-2', className)}
      {...props}
    />
  );
}

export function RequiredAsterisk() {
  return <span className="text-muted-foreground ml-1">*</span>;
}

interface FormLabelProps extends ComponentProps<'label'> {
  nativeLabel?: boolean;
  help?: ReactNode;
  required?: boolean;
}

export function FormLabel({ className, nativeLabel = true, help, required, children, ...props }: FormLabelProps) {
  const label = (
    <Field.Label
      data-slot="form-label"
      nativeLabel={nativeLabel}
      render={nativeLabel ? undefined : <div />}
      className={cn('data-invalid:text-destructive w-fit text-sm/4.5 font-medium select-none', className)}
      {...props}
    >
      {children}
      {required && <RequiredAsterisk />}
    </Field.Label>
  );

  if (help === undefined || help === null) return label;

  return <HelpText content={<Field.Description render={<div />}>{help}</Field.Description>}>{label}</HelpText>;
}

/** Makes its one child Base UI's input `Field.Control`; a Base UI Select or Checkbox joins `FormItem` without it. */
export function FormControl({ children }: { children: ReactElement }) {
  return <Field.Control render={children} />;
}

/** `messages` maps an error type to the text shown for it. */
export function FormMessage({ className, children, messages, ...props }: ComponentProps<'p'> & { messages?: Record<string, string> }) {
  const { t } = useTranslation();
  const { error } = useFieldState();
  const message = (error?.type && messages?.[error.type]) || (error?.message ?? '');
  const body = error ? (message && isTKey(message) ? t(message) : message) : children;

  if (!body) return null;

  return (
    <Field.Error match render={<p />} data-slot="form-message" className={cn('text-destructive text-sm', className)} {...props}>
      {body}
    </Field.Error>
  );
}
