// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { UndoIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useFormContext, useFormState, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
// biome-ignore lint/style/noRestrictedImports: colocated mutation; single-use validator hook scoped to this form field.
import { type CheckSlugData, type CheckSlugResponse, checkSlug } from 'sdk';
import type { ChannelEntityType } from 'shared';
import slugify from 'slugify';
import { useOnlineManager } from '~/hooks/use-online-manager';
import type { ApiError } from '~/lib/api';
import type { BaseFormFieldProps } from '~/modules/common/form-fields/types';
import { Button } from '~/modules/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '~/modules/ui/input-group';
import { cn } from '~/utils/cn';

// The shape of a stored slug: the input lowercases typing, like the API does with an upper-case slug.
const slugPattern = /^[a-z0-9]+(-{1,3}[a-z0-9]+)*$/;

interface SlugFormFieldProps extends Omit<BaseFormFieldProps<{ slug: string }>, 'name' | 'control'> {
  /** Checks the slug's availability while it is typed; without it the submit's answer names a taken slug. */
  checkIn?: { tenantId: string; entityType: ChannelEntityType };
  nameValue?: string;
  description?: string;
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
  // Appended to a derived slug that is too short or taken: the user never fixes a field they did not type in.
  const [suffix] = useState(() => Math.random().toString(36).slice(2, 6));
  const isDerived = !storedSlug && !isDeviating;
  const [availability, setAvailability] = useState<'available' | 'blank' | 'notAvailable'>('blank');
  // Availability responses for a value the user has since replaced are ignored.
  const latestSlugRef = useRef('');

  // Repeated for the focus state: the group's focus ring color would hide the answer while the user types.
  const availabilityRingClass = cn(
    availability === 'available' && 'ring-success focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-success ring-2',
    availability === 'notAvailable' && 'ring-destructive focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-destructive ring-2',
  );

  const slug = useWatch({ control: form.control, name: name });

  const { mutate: checkAvailability } = useMutation<CheckSlugResponse, ApiError, NonNullable<CheckSlugData['body']> & { tenantId: string }>({
    mutationKey: [name],
    // Never toasts: the check runs while the user types, and the field shows a taken slug.
    meta: { suppressGlobalErrorToast: true },
    mutationFn: ({ tenantId, ...body }) => checkSlug({ path: { tenantId }, body }),
    onSuccess: (_, variables) => {
      if (variables.slug !== latestSlugRef.current) return;
      // Clears only the manual availability error; resolver errors on the value stay.
      if (form.getFieldState(name).error?.type === 'manual') form.clearErrors(name);
      setAvailability('available');
    },
    onError: (error, variables) => {
      if (variables.slug !== latestSlugRef.current) return;
      if (error.status !== 409) return setAvailability('blank');
      if (isDerived && !variables.slug.endsWith(suffix)) return form.setValue(name, `${variables.slug}-${suffix}`);
      form.setError(name, { type: 'manual', message: t('error:slug_exists') });
      setAvailability('notAvailable');
    },
  });

  useEffect(() => {
    const value = slug ?? '';
    latestSlugRef.current = value;

    if (value.length < 2 || value === storedSlug) return setAvailability('blank');
    if (!slugPattern.test(value)) return setAvailability('notAvailable');

    setAvailability('blank');
    if (!isOnline || !checkIn) return;
    checkAvailability({ slug: value, ...checkIn });
  }, [slug]);

  useEffect(() => {
    if (!isDerived) return;
    const derived = slugify(nameValue || '', { lower: true, strict: true });
    // A name of one letter, or of letters slugify cannot spell, still gets a valid slug.
    const fallback = derived ? `${derived}-${suffix}` : suffix;
    form.setValue(name, derived.length >= 2 || !nameValue?.trim() ? derived : fallback);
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
          <FormMessage messages={{ invalid_format: t('error:invalid_handle') }} />
        </FormItem>
      )}
    />
  );
}
