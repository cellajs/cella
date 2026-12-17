// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { ArrowRightIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zCreateSubmissionBody } from 'sdk/zod.gen';
import type { z } from 'zod';
import { isTouchInteraction } from '~/lib/input-modality';
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import type { CallbackArgs } from '~/modules/common/form/types';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { SuccessCheckmark } from '~/modules/common/success-checkmark';
import { toaster, toastOffline } from '~/modules/common/toaster/toaster';
import { useCreateSubmissionMutation } from '~/modules/submissions/query';
import type { ButtonProps } from '~/modules/ui/button';
import { FormControl, FormField, FormItem, FormMessage } from '~/modules/ui/form';
import { Input } from '~/modules/ui/input';
import { cn } from '~/utils/cn';
import { formResolver } from '~/utils/form-resolver';

const formSchema = zCreateSubmissionBody;

type FormValues = z.infer<typeof formSchema>;

interface WaitlistFormProps {
  email?: string;
  inputClassName?: string;
  buttonContent?: ReactNode;
  buttonSize?: ButtonProps['size'];
  className?: string;
  callback?: (args: CallbackArgs) => void;
}

/** In an overlay, a sent waitlist entry closes it; elsewhere the form shows where the confirmation went. */
export function WaitlistForm({ email, inputClassName, buttonContent, buttonSize, callback, className }: WaitlistFormProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();
  const [sentTo, setSentTo] = useState<string | null>(null);

  const { mutate: createSubmission, isPending } = useCreateSubmissionMutation();

  const form = useForm<FormValues>({ resolver: formResolver(formSchema), defaultValues: { email: email ?? '', kind: 'waitlist', message: null } });
  // A valid address from the sign-in step hides the email field; an invalid address stays editable.
  const prefilled = formSchema.shape.email.safeParse(email).success;

  const onSubmit = (body: FormValues) => {
    if (!onlineManager.isOnline()) return toastOffline();

    // Every submission gets the same answer; an address with an account gets an email that points to sign-in.
    createSubmission(body, {
      onSuccess: () => {
        if (overlay) {
          toaster.success(t('c:success.waitlist_request'));
          overlay.close();
        } else {
          setSentTo(body.email);
        }
        callback?.({ status: 'success' });
      },
    });
  };

  if (sentTo) {
    return (
      <div role="status" className="flex flex-col items-center gap-2 text-center">
        <SuccessCheckmark className="mb-2" />
        <h2 className="text-foreground text-lg font-medium">{t('c:waitlist_request_sent')}</h2>
        <p className="text-muted-foreground">
          <NamedText i18nKey="c:waitlist_request_sent.text" values={{ email: sentTo }} />
        </p>
      </div>
    );
  }

  return (
    <FormProvider {...form}>
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit, defaultOnInvalid)}
        className={cn('max-xs:min-w-full flex items-start gap-4 max-sm:flex-col', className)}
      >
        <FormField
          control={form.control}
          name="email"
          render={({ field }) => (
            <FormItem className={cn('w-full grow', prefilled && 'hidden')}>
              <FormControl>
                <Input {...field} className={inputClassName} type="email" autoFocus={!isTouchInteraction()} placeholder={t('c:email')} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <SubmitButton loading={isPending} size={buttonSize} className="w-full px-6">
          {buttonContent || (
            <>
              {t('c:join')}
              <ArrowRightIcon />
            </>
          )}
        </SubmitButton>
      </form>
    </FormProvider>
  );
}
