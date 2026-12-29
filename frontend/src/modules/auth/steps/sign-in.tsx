// review:unreviewed

import { useSearch } from '@tanstack/react-router';
import { ArrowRightIcon, MailIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { type SignInWithPasskeyData, signInWithPasskey } from 'sdk';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { AuthEmailButton, AuthHeader, InvitationAvatar } from '~/modules/auth/auth-header';
import { authStore, useAuthStore } from '~/modules/auth/auth-store';
import { LegalNotice } from '~/modules/auth/legal-notice';
import { isConditionalMediationAvailable, startConditionalMediation } from '~/modules/auth/methods/passkey-credentials';
import { useNavigateAfterAuth } from '~/modules/auth/post-auth-redirect';
import { useOtherAccountInvitation, useSendMagicLinkMutation } from '~/modules/auth/query';
import { SignUpDisabled } from '~/modules/auth/sign-up-disabled';
import { EmailField, type EmailFormValues, emailFormSchema } from '~/modules/auth/steps/email-field';
import { useRestrictedMode } from '~/modules/auth/use-restricted-mode';
import { defaultOnInvalid } from '~/modules/common/form/form-on-invalid';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { toaster } from '~/modules/common/toaster/toaster';
import { userStore, useUserStore } from '~/modules/user/user-store';
import { formResolver } from '~/utils/form-resolver';

const passkeyEnabled = isAuthMethodEnabled('passkey');
const magicLinkEnabled = isAuthMethodEnabled('magic');

export function SignInStep() {
  const { t } = useTranslation();
  const invitation = useOtherAccountInvitation();
  const email = useAuthStore((state) => state.email);
  const inviteOtherAccount = useAuthStore((state) => state.inviteOtherAccount);
  const restrictedMode = useRestrictedMode();

  const lastUser = useUserStore((state) => state.lastUser);
  const { tokenId } = useSearch({ from: '/_public/auth/authenticate' });
  const navigateAfterAuth = useNavigateAfterAuth();

  const abortRef = useRef<AbortController | null>(null);
  const submitButtonRef = useRef<HTMLButtonElement>(null);
  const [conditionalMediationSupported, setConditionalMediationSupported] = useState(false);

  const form = useForm<EmailFormValues>({ resolver: formResolver(emailFormSchema), defaultValues: { email } });

  useEffect(() => {
    if (!passkeyEnabled) return;
    void isConditionalMediationAvailable().then(setConditionalMediationSupported);
  }, []);

  const startMediation = () => {
    if (!conditionalMediationSupported) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const handleCredential = async (body: SignInWithPasskeyData['body']) => {
      try {
        await signInWithPasskey({ body });
        navigateAfterAuth();
      } catch {
        toaster.error(t('error:passkey_verification_failed'));
      }
    };

    startConditionalMediation(handleCredential, controller.signal).catch(() => {
      // Aborted or no credential selected, expected when retrying or navigating.
    });
  };

  useEffect(() => () => abortRef.current?.abort(), []);

  const { mutate: sendLink, isPending: isSending } = useSendMagicLinkMutation();

  // Without magic links a passkey signs in: the passkey the browser offers identifies the account.
  const onSubmit = () => {
    if (magicLinkEnabled) return sendLink({ email: form.getValues('email'), mode: restrictedMode ? 'neutral' : 'signin' });
    startMediation();
    setTimeout(() => submitButtonRef.current?.focus(), 0);
  };

  const resetAuth = () => {
    // Accepting an invitation with another account: back to choosing the address, the invitation stays in hand.
    if (inviteOtherAccount) return authStore.getState().setStep('checkEmail', '');
    userStore.getState().reset();
    authStore.getState().reset();
  };

  const getTitle = () => {
    if (restrictedMode) return t('c:sign_in');
    if (tokenId) return t('c:invite.sign_in');
    if (lastUser) return t('c:welcome_back');
    return t('c:sign_in_as');
  };

  return (
    <FormProvider {...form}>
      <AuthHeader
        image={invitation && <InvitationAvatar invitation={invitation} />}
        title={getTitle()}
        description={
          restrictedMode &&
          !appConfig.has.selfRegistration && <SignUpDisabled onRequest={() => authStore.getState().setStep('waitlist', form.getValues('email'))} />
        }
      >
        {!restrictedMode && <AuthEmailButton email={email} onClick={resetAuth} disabled={!!tokenId && !inviteOtherAccount} />}
      </AuthHeader>

      {restrictedMode && appConfig.has.selfRegistration && <LegalNotice mode="continue" />}

      {/* Built at submit time: a ref-reading handler passed during render opts this step out of the compiler */}
      {(passkeyEnabled || magicLinkEnabled) && (
        <form noValidate onSubmit={(event) => form.handleSubmit(onSubmit, defaultOnInvalid)(event)} className="flex flex-col gap-4">
          <EmailField control={form.control} hidden={!restrictedMode} />

          <SubmitButton ref={submitButtonRef} loading={isSending} size="block">
            {magicLinkEnabled ? (
              <>
                <MailIcon />
                {t('c:sign_in_with_resource', { resource: t('c:email') })}
              </>
            ) : (
              <>
                {t('c:sign_in')}
                <ArrowRightIcon />
              </>
            )}
          </SubmitButton>
        </form>
      )}
    </FormProvider>
  );
}
