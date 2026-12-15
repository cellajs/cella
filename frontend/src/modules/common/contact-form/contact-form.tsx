// review:unreviewed

import { MailIcon, MessageSquareIcon, SendIcon } from 'lucide-react';
import { Suspense } from 'react';
import { FormProvider, type SubmitHandler, type UseFormProps } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zCreateRequestBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import type { z } from 'zod';
import { useBreakpointAbove } from '~/hooks/use-breakpoints';
import { useFormWithDraft } from '~/modules/common/form/use-form-with-draft';
import { CancelButton } from '~/modules/common/form-fields/cancel-button';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';
import { useUIStore } from '~/modules/common/ui-store';
import { useCreateRequestMutation } from '~/modules/requests/query';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupTextarea } from '~/modules/ui/input-group';
import { useUserStore } from '~/modules/user/user-store';
import { formResolver } from '~/utils/form-resolver';
import { lazyNamed } from '~/utils/lazy-named';

const ContactFormMap = lazyNamed(() => import('~/modules/common/contact-form/contact-form-map'), 'ContactFormMap');

/** The draft's id and its dialog's: the dialog marks the draft's unsaved changes by it. */
export const contactFormDialogId = 'contact-form';

// A contact request without a message says nothing
const formSchema = zCreateRequestBody.extend({ message: zCreateRequestBody.shape.message.unwrap().trim().min(1) });

type FormValues = z.infer<typeof formSchema>;

/** True when `ContactMap` renders: a large screen, a map style for the mode and the company's coordinates. */
export const useShowContactMap = () => {
  const isLargeScreen = useBreakpointAbove('lg');
  const hasMapStyle = useUIStore((state) => !!appConfig.mapStyleUrls[state.mode]);
  return isLargeScreen && hasMapStyle && !!appConfig.company.address?.coordinates;
};

export function ContactMap() {
  return (
    <Suspense>
      <ContactFormMap />
    </Suspense>
  );
}

/** Sends a contact request, then closes the overlay that holds the form. */
export function ContactForm() {
  const { t } = useTranslation();
  const user = useUserStore((state) => state.user);
  const overlay = useOverlayClose();

  const formOptions: UseFormProps<FormValues> = {
    resolver: formResolver(formSchema),
    defaultValues: { email: user?.email ?? '', message: '', kind: 'contact' },
  };

  const form = useFormWithDraft<FormValues>(contactFormDialogId, { formOptions });

  const { mutate: createRequest, isPending } = useCreateRequestMutation();

  const onSubmit: SubmitHandler<FormValues> = (body) =>
    createRequest(body, {
      onSuccess: () => {
        toaster.success(t('c:success.send_message'));

        overlay?.close();
        form.reset();
      },
    });

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit(onSubmit)} className="flex w-full flex-col gap-4 md:gap-6">
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem name="email">
              <FormLabel className="max-sm:sr-only" required>
                {t('c:email')}
              </FormLabel>
              <InputGroup>
                <InputGroupAddon>
                  <MailIcon />
                </InputGroupAddon>
                <FormControl>
                  <InputGroupInput
                    type="email"
                    autoComplete="email"
                    placeholder={t('c:placeholder.your_input', { inputLabel: t('c:email') })}
                    {...field}
                  />
                </FormControl>
              </InputGroup>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="message"
          render={({ field }) => (
            <FormItem name="message">
              <FormLabel className="max-sm:sr-only" required>
                {t('c:message')}
              </FormLabel>
              <InputGroup>
                <InputGroupAddon className="self-start pt-3">
                  <MessageSquareIcon />
                </InputGroupAddon>
                <FormControl>
                  <InputGroupTextarea
                    autoResize
                    className="min-h-24 sm:min-h-32 lg:min-h-50"
                    placeholder={t('c:placeholder.your_input', { inputLabel: t('c:message') })}
                    {...field}
                  />
                </FormControl>
              </InputGroup>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormActions>
          <SubmitButton loading={isPending} icon={<SendIcon />}>
            {t('c:send')}
          </SubmitButton>
          <CancelButton dirty={form.isDirty} onClick={() => form.reset()} />
        </FormActions>
      </form>
    </FormProvider>
  );
}
