// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { UndoIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
import { type UseFormSetError, useFormContext, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { isUuid } from 'shared/utils/entity-id';
import slugify from 'slugify';
import { useDebounce } from '~/hooks/use-debounce';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { ApiError } from '~/lib/api';
import { type SlugCheckIn, slugAvailabilityQueryOptions } from '~/modules/common/form-fields/query';
import { OfflineNote } from '~/modules/common/offline-note';
import { typingPause } from '~/modules/common/search/search-field';
import { Button } from '~/modules/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '~/modules/ui/input-group';
import { cn } from '~/utils/cn';

// The API's slug pattern, lower case only: the input lowercases what is typed.
const slugPattern = /^[a-z0-9]+(-{1,3}[a-z0-9]+)*$/;

interface SlugForm {
  setError: UseFormSetError<{ slug: string }>;
}

// A manual error: the next check that finds the slug available clears it.
const setSlugTaken = (form: SlugForm) => form.setError('slug', { type: 'manual', message: i18n.t('error:slug_exists') });

/** A mutation's `onError` for a form with a `SlugFormField`: a slug the save rejects as taken shows on the field. */
export const showTakenSlug = (form: SlugForm) => (error: ApiError) => {
  if (error.type === 'slug_exists') setSlugTaken(form);
};

interface SlugFormFieldProps {
  label: string;
  required?: boolean;
  disabled?: boolean;
  description?: string;
  /** Checks the slug's availability while it is typed; without it the submit's response reports a taken slug. */
  checkIn?: SlugCheckIn;
  nameValue?: string;
  prefix?: string;
}

/** Derives the slug from `nameValue` until the user edits it, and checks its availability in `checkIn`. */
export function SlugFormField({ label, required = true, disabled, description, nameValue, checkIn, prefix }: SlugFormFieldProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();

  const name = 'slug';
  const form = useFormContext<{ slug: string }>();
  const storedSlug = useFormState({ control: form.control }).defaultValues?.slug;

  const [isDeviating, setIsDeviating] = useState(false);
  // Appended to a derived slug that is too short or taken.
  const [suffix] = useState(() => Math.random().toString(36).slice(2, 6));
  const isDerived = !storedSlug && !isDeviating;

  const slug = useWatch({ control: form.control, name: name });
  const typedSlug = useDebounce(slug, typingPause);
  const isSettled = slug === typedSlug;
  const isCheckable = typedSlug.length >= 2 && typedSlug !== storedSlug;
  // The API rejects a UUID-shaped slug: a URL reads a UUID in a slug position as an id.
  const isWellFormed = slugPattern.test(typedSlug) && !isUuid(typedSlug);
  const checksLater = !!checkIn && isCheckable && isWellFormed && !isOnline;
  const check = checkIn && isOnline && isCheckable && isWellFormed ? { slug: typedSlug, ...checkIn } : undefined;
  const { data: available } = useQuery(slugAvailabilityQueryOptions(check));

  const isAvailable = isSettled && available === true;
  const isTaken = isSettled && isCheckable && (!isWellFormed || available === false);

  const availabilityRingClass = cn(
    isAvailable && 'ring-success focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-success ring-2',
    isTaken && 'ring-destructive focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-destructive ring-2',
  );

  const applyAvailability = useEffectEvent((available: boolean, typedSlug: string) => {
    if (available) {
      if (form.getFieldState(name).error?.type === 'manual') form.clearErrors(name);
      return;
    }
    if (isDerived && !typedSlug.endsWith(suffix)) return form.setValue(name, `${typedSlug}-${suffix}`);
    setSlugTaken(form);
  });
  useEffect(() => {
    if (isSettled && available !== undefined) applyAvailability(available, typedSlug);
  }, [available, typedSlug, isSettled]);

  const deriveSlug = useEffectEvent((nameValue: string | undefined) => {
    if (!isDerived) return;
    const derived = slugify(nameValue || '', { lower: true, strict: true });
    // A one-letter name, or one slugify cannot spell, takes the suffix.
    const fallback = derived ? `${derived}-${suffix}` : suffix;
    form.setValue(name, derived.length >= 2 || !nameValue?.trim() ? derived : fallback);
  });
  useEffect(() => {
    deriveSlug(nameValue);
  }, [nameValue]);

  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field: { value: formFieldValue, onChange, ...rest } }) => (
        <FormItem name={name} disabled={disabled}>
          <FormLabel help={description} required={required}>
            {label}
          </FormLabel>
          <InputGroup className={availabilityRingClass}>
            <FormControl>
              <InputGroupInput
                onFocus={() => setIsDeviating(true)}
                value={formFieldValue || ''}
                onChange={(event) => onChange(event.target.value.toLowerCase())}
                {...rest}
              />
            </FormControl>
            {prefix && (
              <InputGroupAddon>
                <InputGroupText className={cn('text-xs', !formFieldValue && 'text-muted-foreground')}>{prefix}</InputGroupText>
              </InputGroupAddon>
            )}

            {storedSlug && storedSlug !== slug && (
              <InputGroupAddon align="inline-end">
                <Button variant="ghost" size="sm" aria-label={t('c:revert_handle')} onClick={() => form.resetField(name)} className="h-full">
                  <UndoIcon />
                  <span className="max-sm:hidden">{t('c:revert')}</span>
                </Button>
              </InputGroupAddon>
            )}
          </InputGroup>
          {checksLater && <OfflineNote>{t('c:offline.slug_check')}</OfflineNote>}
          <FormMessage messages={{ invalid_format: t('error:invalid_handle') }} />
        </FormItem>
      )}
    />
  );
}
