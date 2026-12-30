// review:unreviewed

import i18n from 'i18next';
import { FingerprintPatternIcon, MailIcon, SmartphoneIcon } from 'lucide-react';
import { Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isAuthMethodEnabled } from 'shared';
import { useCreatePasskeyMutation } from '~/modules/auth/account/query';
import { OneTimeCodeForm } from '~/modules/auth/methods/one-time-code-form';
import { getPasskeyStepUpCredential } from '~/modules/auth/methods/passkey-credentials';
import { useCheckEnrollStepUpMutation, useSendStepUpCodeMutation, useStepUpMutation } from '~/modules/auth/step-up/query';
import { StepUpDismissedError, type StepUpMethod } from '~/modules/auth/step-up/step-up-retry';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { NamedText } from '~/modules/common/named-text';
import { lastTriggerRef } from '~/modules/common/overlay/trigger-focus';
import { toaster } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import { getCurrentUser } from '~/modules/user/user-store';
import { lazyNamed } from '~/utils/lazy-named';

const TotpSetup = lazyNamed(() => import('~/modules/auth/account/totp-setup'), 'TotpSetup');

const dialogId = 'step-up';

type Factor = 'passkey' | 'totp';
type View = 'choose' | 'totp' | 'code' | 'add' | 'totp-setup';

const isFactor = (method: StepUpMethod): method is Factor => method === 'passkey' || method === 'totp';

const firstView = (methods: StepUpMethod[]): View => (methods.includes('enroll') && !methods.some(isFactor) ? 'add' : 'choose');

const confirmHeading = () => ({ title: i18n.t('c:step_up'), description: i18n.t('c:step_up.text') });

const headings: Record<View, (holdsFactor: boolean) => { title: string; description: string }> = {
  choose: confirmHeading,
  totp: confirmHeading,
  code: () => ({ title: i18n.t('c:step_up.code'), description: i18n.t('c:step_up.code.text', { email: getCurrentUser().email ?? '' }) }),
  add: (holdsFactor) => ({
    title: i18n.t('c:step_up.add_factor'),
    description: i18n.t(holdsFactor ? 'c:step_up.new_factor.text' : 'c:step_up.add_factor.text'),
  }),
  'totp-setup': () => ({ title: i18n.t('c:setup_resource', { resource: i18n.t('c:totp') }), description: i18n.t('c:totp_qr.text') }),
};

/** Resolves once this session is stepped up; rejects with `StepUpDismissedError` when the dialog closes. */
export const openStepUpDialog = (methods: StepUpMethod[]) =>
  new Promise<void>((resolve, reject) => {
    let steppedUp = false;
    dialoger.getState().create(
      <StepUpDialog
        methods={methods}
        onStepUp={() => {
          steppedUp = true;
          dialoger.getState().remove(dialogId);
          resolve();
        }}
      />,
      {
        id: dialogId,
        triggerRef: lastTriggerRef,
        className: 'sm:max-w-md',
        ...headings[firstView(methods)](methods.some(isFactor)),
        onClose: () => {
          if (!steppedUp) reject(new StepUpDismissedError());
        },
      },
    );
  });

/** Asks the user to prove it's them; setting up a missing or lost factor here also steps the session up. */
function StepUpDialog({ methods, onStepUp }: { methods: StepUpMethod[]; onStepUp: () => void }) {
  const { t } = useTranslation();
  const holdsFactor = methods.some(isFactor);
  const [view, setViewState] = useState<View>(firstView(methods));
  // The first view's headings come with the dialog's creation
  const setView = (nextView: View) => {
    setViewState(nextView);
    dialoger.getState().update(dialogId, headings[nextView](holdsFactor));
  };
  // The factor to set up once the emailed code is in; null when the code is the step-up itself.
  const [next, setNext] = useState<Factor | null>(null);
  // A wrong code remounts the form, so the code is entered again.
  const [codeVersion, setCodeVersion] = useState(0);

  const { mutate: prove, isPending: proving } = useStepUpMutation();
  const { mutate: sendStepUpCode, isPending: sending } = useSendStepUpCodeMutation();
  const { mutate: checkStepUp, isPending: checking } = useCheckEnrollStepUpMutation();
  const { mutate: addPasskey, isPending: addingPasskey } = useCreatePasskeyMutation();

  const sendCode = () => sendStepUpCode(undefined, { onSuccess: () => setView('code') });

  const setUp = (factor: Factor) => {
    if (factor === 'passkey') addPasskey(undefined, { onSuccess: onStepUp });
    else setView('totp-setup');
  };

  // Setting up a factor asks for presence first: a recent sign-in, a factor held, or else the emailed code.
  const startSetUp = (factor: Factor) =>
    checkStepUp(undefined, {
      onSuccess: ({ steppedUp }) => {
        if (steppedUp) return setUp(factor);
        setNext(factor);
        sendCode();
      },
    });

  const confirmWithPasskey = async () => {
    try {
      prove({ passkeyAssertion: await getPasskeyStepUpCredential() }, { onSuccess: onStepUp });
    } catch {
      toaster.error(t('error:passkey_verification_failed'));
    }
  };

  const submitCode = ({ code }: { code: string }) =>
    prove({ emailCode: code }, { onSuccess: () => (next ? setUp(next) : onStepUp()), onError: () => setCodeVersion((version) => version + 1) });

  if (view === 'totp') {
    return (
      <OneTimeCodeForm
        label={t('c:totp_verify')}
        loading={proving}
        onSubmit={({ code }) => prove({ totpCode: code }, { onSuccess: onStepUp })}
        onCancel={() => setView('choose')}
      />
    );
  }

  if (view === 'code') {
    return (
      <div className="flex flex-col gap-3">
        <OneTimeCodeForm
          key={codeVersion}
          label={t('c:step_up.code_label')}
          loading={proving}
          onSubmit={submitCode}
          onCancel={() => setView(next ? 'add' : 'choose')}
        />
        <p className="text-muted-foreground text-center text-sm">
          {t('c:step_up.no_email')}{' '}
          <InlineLinkButton disabled={sending} onClick={sendCode}>
            {t('c:step_up.code_resend')}
          </InlineLinkButton>
        </p>
      </div>
    );
  }

  if (view === 'totp-setup') {
    return (
      <Suspense fallback={<Skeleton className="mx-auto my-3 size-72.75" />}>
        <TotpSetup onDone={onStepUp} onCancel={() => setView('add')} />
      </Suspense>
    );
  }

  if (view === 'add') {
    return (
      <div className="flex flex-col gap-2">
        {isAuthMethodEnabled('passkey') && (
          <Button className="w-full" loading={checking || sending || addingPasskey} onClick={() => startSetUp('passkey')}>
            <FingerprintPatternIcon />
            {t('c:add_resource', { resource: t('c:passkey') })}
          </Button>
        )}
        {isAuthMethodEnabled('totp') && (
          <Button variant="secondary" className="w-full" disabled={checking || sending} onClick={() => startSetUp('totp')}>
            <SmartphoneIcon />
            {t('c:step_up.add_totp')}
          </Button>
        )}
        {holdsFactor && (
          <Button variant="ghost" className="w-full" onClick={() => setView('choose')}>
            {t('c:back')}
          </Button>
        )}
      </div>
    );
  }

  const factors = methods.filter(isFactor);
  if (!factors.length) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-sm">
          <NamedText i18nKey="c:step_up.email.text" values={{ email: getCurrentUser().email ?? '' }} />
        </p>
        <Button className="w-full" loading={sending} onClick={sendCode}>
          <MailIcon />
          {t('c:step_up.email')}
        </Button>
      </div>
    );
  }

  const recovery = methods.includes('enroll') ? 'enroll' : methods.includes('email') ? 'email' : null;

  return (
    <div className="flex flex-col gap-2">
      {factors.includes('passkey') && (
        <Button variant="secondary" className="w-full" loading={proving} onClick={confirmWithPasskey}>
          <FingerprintPatternIcon />
          {t('c:confirm_with_resource', { resource: t('c:passkey') })}
        </Button>
      )}
      {factors.includes('totp') && (
        <Button variant="secondary" className="w-full" onClick={() => setView('totp')}>
          <SmartphoneIcon />
          {t('c:confirm_with_resource', { resource: t('c:totp') })}
        </Button>
      )}
      {recovery && (
        <p className="text-muted-foreground mt-2 text-center text-sm">
          {t('c:step_up.lost_factor')}{' '}
          <InlineLinkButton disabled={sending} onClick={() => (recovery === 'enroll' ? setView('add') : sendCode())}>
            {t(recovery === 'enroll' ? 'c:step_up.new_factor' : 'c:step_up.email')}
          </InlineLinkButton>
        </p>
      )}
    </div>
  );
}
