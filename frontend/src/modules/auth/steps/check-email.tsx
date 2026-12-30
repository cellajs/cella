// review:unreviewed

import { ArrowRightIcon } from 'lucide-react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { AuthHeader, InvitationAvatar } from '~/modules/auth/auth-header';
import { authStore, useAuthStore } from '~/modules/auth/auth-store';
import { LegalNotice } from '~/modules/auth/legal-notice';
import { useCheckEmailMutation, useOtherAccountInvitation, useSendMagicLinkMutation } from '~/modules/auth/query';
import { SignUpDisabled } from '~/modules/auth/sign-up-disabled';
import { EmailField, type EmailFormValues, emailFormSchema } from '~/modules/auth/steps/email-field';
import { useRestrictedMode } from '~/modules/auth/use-restricted-mode';
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { formResolver } from '~/utils/form-resolver';

const magicLinkEnabled = isAuthMethodEnabled('magic');

export function CheckEmailStep() {
  const { t } = useTranslation();
  const invitation = useOtherAccountInvitation();

  const inviteOtherAccount = useAuthStore((state) => state.inviteOtherAccount);
  const restrictedMode = useRestrictedMode();

  const title = invitation
    ? t('c:invite.join', { name: invitation.channelName })
    : inviteOtherAccount
      ? t('c:invite.sign_in')
      : appConfig.has.selfRegistration
        ? t('c:sign_in_or_up')
        : t('c:sign_in');

  const form = useForm<EmailFormValues>({ resolver: formResolver(emailFormSchema), defaultValues: { email: '' } });

  const { mutate: sendLink, isPending: isSending } = useSendMagicLinkMutation();

  const { mutate: checkEmail, isPending: isChecking } = useCheckEmailMutation();

  const continueWith = (email: string, recognized: boolean) => {
    if (magicLinkEnabled) return sendLink({ email, mode: recognized ? 'signin' : 'neutral' });
    // Without magic links the sign-in step offers the passkey.
    if (!recognized) authStore.getState().setRestrictedMode(true);
    authStore.getState().setStep('signIn', email);
  };

  // Only a browser that signed in to the address learns it has an account; any other gets the same link and page.
  const submitEmail = ({ email }: EmailFormValues) =>
    restrictedMode ? continueWith(email, false) : checkEmail({ email }, { onSuccess: ({ recognized }) => continueWith(email, recognized) });

  return (
    <FormProvider {...form}>
      {/* An invitation in hand needs no sign-up: its line shows without the sign-up notice */}
      <AuthHeader
        image={invitation && <InvitationAvatar invitation={invitation} />}
        title={title}
        description={
          inviteOtherAccount
            ? t('c:invite.sign_in.text')
            : !appConfig.has.selfRegistration && (
                <SignUpDisabled onRequest={() => authStore.getState().setStep('waitlist', form.getValues('email'))} />
              )
        }
      />

      {appConfig.has.selfRegistration && !inviteOtherAccount && <LegalNotice mode="continue" />}

      {(isAuthMethodEnabled('passkey') || magicLinkEnabled) && (
        <form noValidate onSubmit={form.handleSubmit(submitEmail, defaultOnInvalid)} className="flex flex-col gap-4">
          <EmailField control={form.control} />
          <SubmitButton loading={isChecking || isSending} size="block">
            {t('c:continue')}
            <ArrowRightIcon />
          </SubmitButton>
        </form>
      )}
    </FormProvider>
  );
}
