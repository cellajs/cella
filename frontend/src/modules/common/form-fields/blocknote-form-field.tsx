// review:unreviewed

import type { MouseEvent, RefObject } from 'react';
import { type FieldValues, get } from 'react-hook-form';
import { BlockNote, type BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';
import { blocknoteHasContent } from '~/modules/common/blocknote/helpers/blocknote-has-content';
import type { EditorProps } from '~/modules/common/blocknote/types';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { cn } from '~/utils/cn';

export type BlockNoteContentFormFieldProps<TFieldValues extends FieldValues> = BaseFormFieldProps<TFieldValues> & {
  baseBlockNoteProps: Omit<EditorProps, 'defaultValue'>;
  autoFocus?: boolean;
  /** Draws the input box and its focus ring; without it the text keeps the side menu's gutter. */
  framed?: boolean;
  contentApiRef?: RefObject<BlockNoteContentApi | null>;
};

// A contenteditable is no `htmlFor` target.
const focusEditor = (event: MouseEvent<HTMLLabelElement>) =>
  event.currentTarget.closest('[data-slot=form-item]')?.querySelector<HTMLElement>('[contenteditable=true]')?.focus();

export function BlockNoteContentFormField<TFieldValues extends FieldValues>({
  control,
  name,
  label,
  required,
  description,
  disabled,
  autoFocus,
  framed = true,
  contentApiRef,
  baseBlockNoteProps,
}: BlockNoteContentFormFieldProps<TFieldValues>) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field: { onChange, value }, fieldState: { invalid }, formState: { defaultValues } }) => {
        // An emptied document takes the blank default back, or the form would stay dirty.
        const blank = get(defaultValues, name);
        const emptyValue = typeof blank === 'string' && blocknoteHasContent(blank) ? '' : blank;

        return (
          <FormItem name={name} disabled={disabled}>
            {label && (
              <FormLabel help={description} required={required} onClick={focusEditor}>
                {label}
              </FormLabel>
            )}
            <BlockNote
              commitOnEveryChange
              autoFocus={autoFocus}
              editable={!disabled}
              defaultValue={value}
              onCommit={(strBlocks) => onChange(blocknoteHasContent(strBlocks) ? strBlocks : emptyValue)}
              ariaLabel={label}
              contentApiRef={contentApiRef}
              {...baseBlockNoteProps}
              className={cn(
                'bn-field text-sm',
                framed && 'focus-within-effect border-input bg-background rounded-md border',
                framed && invalid && 'border-destructive',
                baseBlockNoteProps.className,
              )}
            />
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
