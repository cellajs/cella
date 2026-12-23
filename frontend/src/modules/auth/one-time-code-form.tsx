// review:unreviewed

import { FormProvider, useForm, useFormState } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { zCreateTotpBody } from 'sdk/zod.gen';
import { appConfig } from 'shared';
import type { z } from 'zod';
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { Button } from '~/modules/ui/button';
import { FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '~/modules/ui/input-otp';
import { formResolver } from '~/utils/form-resolver';

const formSchema = zCreateTotpBody;
type FormValues = z.infer<typeof formSchema>;

interface OneTimeCodeFormProps {
  onSubmit: (data: FormValues) => void;
  onCancel: () => void;
  /** Labels the code the form asks for: an authenticator's or an emailed one. */
  label: string;
  loading?: boolean;
  /** 'page' draws the auth page's block buttons on glass (default: 'dialog'). */
  layout?: 'page' | 'dialog';
}

/** Asks for a code of `appConfig.totp.digits` digits; Cancel clears a typed code first. */
export function OneTimeCodeForm({ onSubmit, onCancel, label, loading, layout = 'dialog' }: OneTimeCodeFormProps) {
  const { t } = useTranslation();
  const size = layout === 'page' ? 'block' : undefined;

  const form = useForm<FormValues>({ resolver: formResolver(formSchema), defaultValues: { code: '' } });

  const { isValid, isDirty } = useFormState({ control: form.control });

  const clearOrCancel = () => {
    if (isDirty) form.reset();
    else onCancel();
  };

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit((data) => onSubmit(data), defaultOnInvalid)}>
        <FormField
          control={form.control}
          name="code"
          render={({ field: { value, onChange, onBlur, name, ref } }) => (
            <FormItem name="code" className="mb-6">
              <FormLabel className="mb-1 self-center">{label}</FormLabel>
              {/* OTPField reads the surrounding Field itself and binds to the form value directly. */}
              <InputOTP
                name={name}
                value={value || ''}
                onValueChange={onChange}
                onBlur={onBlur}
                disabled={loading}
                length={appConfig.totp.digits}
                className="justify-center"
              >
                <InputOTPGroup>
                  {Array.from({ length: appConfig.totp.digits }).map((_, index) => (
                    <InputOTPSlot
                      // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length OTP slots, never reordered.
                      key={index}
                      ref={index === 0 ? ref : undefined}
                      autoFocus={index === 0}
                      className="text-lg sm:h-12 sm:w-10"
                    />
                  ))}
                </InputOTPGroup>
              </InputOTP>
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="flex flex-col gap-2">
          <SubmitButton disabled={!isValid} loading={loading} size={size}>
            {t('c:confirm')}
          </SubmitButton>

          <Button type="reset" variant={layout === 'page' ? 'glass' : 'secondary'} size={size} onClick={clearOrCancel}>
            {isDirty ? t('c:clear') : t('c:cancel')}
          </Button>
        </div>
      </form>
    </FormProvider>
  );
}
