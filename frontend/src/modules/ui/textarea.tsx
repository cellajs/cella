// review:unreviewed

import type { ComponentProps } from 'react';
import { useAutoResize } from '~/modules/ui/use-auto-resize';
import { cn } from '~/utils/cn';

export interface TextareaProps extends ComponentProps<'textarea'> {
  autoResize?: boolean;
}

export function Textarea({ className, autoResize = false, ref, ...props }: TextareaProps) {
  const { areaRef } = useAutoResize(autoResize, props.value);

  const setRefs = (node: HTMLTextAreaElement | null) => {
    areaRef.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  };

  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'focus-effect border-input bg-background text-md selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground aria-invalid:border-destructive flex field-sizing-content min-h-16 w-full rounded-md border px-3 py-2 outline-hidden transition-[color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
        autoResize && 'resize-none overflow-hidden',
        className,
      )}
      ref={setRefs}
      {...props}
    />
  );
}
