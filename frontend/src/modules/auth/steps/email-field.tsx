// review:unreviewed

import type { Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zCheckEmailBody } from 'sdk/zod.gen';
import type { z } from 'zod';
import { isTouchInteraction } from '~/lib/input-modality';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { Input } from '~/modules/ui/input';
import { cn } from '~/utils/cn';

export const emailFormSchema = zCheckEmailBody;
export type EmailFormValues = z.infer<typeof emailFormSchema>;

interface EmailFieldProps {
  control: Control<EmailFormValues>;
  /** Keeps an earlier step's address in the form, out of view, the tab order and autofill. */
  hidden?: boolean;
}

export function EmailField({ control, hidden = false }: EmailFieldProps) {
  const { t } = useTranslation();

  return (
    <FormField
      control={control}
      name="email"
      render={({ field }) => (
        // Spacing by margin: a gap would add space around every node a browser extension injects
        <FormItem className={cn('gap-0', hidden && 'hidden')}>
          {/* Hidden on purpose: the placeholder is the visible cue */}
          <FormLabel className="sr-only">{t('c:email')}</FormLabel>
          <FormControl>
            <Input
              {...field}
              disabled={hidden}
              type="email"
              className="glass h-12 rounded-xl"
              autoFocus={!hidden && !isTouchInteraction()}
              autoComplete={hidden ? 'off' : 'email'}
              placeholder={t('c:your_email_address')}
            />
          </FormControl>
          <FormMessage className="mt-2" />
        </FormItem>
      )}
    />
  );
}
