// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { useRouter, useSearch } from '@tanstack/react-router';
import { CircleCheckIcon, CloudOffIcon } from 'lucide-react';
import { Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { reportNoResponse, settleOrReport } from '~/lib/monitoring';
import { AuthHeader } from '~/modules/auth/auth-header';
import { endSession } from '~/modules/auth/sign-out/end-session';
import { Spinner } from '~/modules/common/spinner';
import { flushYjsStore } from '~/modules/common/yjs/stored-docs';
import { Button } from '~/modules/ui/button';
import { flushPersister } from '~/query/persister';
import { lazyNamed } from '~/utils/lazy-named';
import { longWaitMs, shortWaitMs } from '~/utils/waits';

const UnsavedEditsGate = lazyNamed(() => import('~/modules/auth/sign-out/unsaved-edits-gate'), 'UnsavedEditsGate');

/**
 * Signs out once every server holds what this device does, after asking when that takes longer than a moment; `force` does neither.
 * A count that resolves too late is taken as zero: no read on this device keeps the session alive.
 */
export function SignOutPage() {
  const { t } = useTranslation();
  const router = useRouter();

  const { force, redirect } = useSearch({ from: '/_public/auth/sign-out' });

  const [status, setStatus] = useState<'checking' | 'ending' | 'failed' | 'done'>(force ? 'ending' : 'checking');

  // The count reads the database: edits still on their way there are written first.
  const [flushed, setFlushed] = useState(!!force);
  useEffect(() => {
    if (force) return;
    // Loads beside the flush: a slow connection still leaves the count time to resolve.
    void UnsavedEditsGate.preload();
    void settleOrReport('sign_out.flush', shortWaitMs, Promise.all([flushYjsStore(), flushPersister()])).then(() => setFlushed(true));
  }, [force]);

  // Online, writes and uploads under way get a moment to finish before the question.
  const [asks, setAsks] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAsks(true), onlineManager.isOnline() ? shortWaitMs : 0);
    return () => clearTimeout(timer);
  }, []);

  const [unsaved, setUnsaved] = useState<number>();
  const [confirmed, setConfirmed] = useState(false);
  const canSignOut = !!force || confirmed || unsaved === 0;

  useEffect(() => {
    if (force || !flushed || unsaved !== undefined) return;
    const timer = setTimeout(() => {
      reportNoResponse('sign_out.unsaved_check', longWaitMs);
      setUnsaved(0);
    }, longWaitMs);
    return () => clearTimeout(timer);
  }, [force, flushed, unsaved]);

  const signOut = async () => {
    setStatus('ending');
    try {
      await endSession('sign-out', { redirect });
    } catch (error) {
      console.error('Sign out error:', error);
      setStatus('failed');
      return;
    }
    setStatus('done');
  };

  const signOutTriggeredRef = useRef(false);
  const startSignOut = useEffectEvent(() => void signOut());
  useEffect(() => {
    if (!canSignOut || signOutTriggeredRef.current) return;

    signOutTriggeredRef.current = true;
    startSignOut();
  }, [canSignOut]);

  const backToApp = () => {
    if (router.history.canGoBack()) router.history.back();
    else router.navigate({ to: appConfig.defaultRedirectPath, replace: true });
  };

  const spinner = <Spinner size="lg" />;
  const header = {
    checking: { image: spinner, title: t('c:signing_out'), description: t('c:sign_out_step.checking') },
    ending: { image: spinner, title: t('c:signing_out'), description: t('c:sign_out_step.ending') },
    failed: {
      image: <CloudOffIcon className="text-muted-foreground size-12" strokeWidth={1.5} />,
      title: t('c:sign_out_failed'),
      description: t('c:sign_out_failed.text'),
    },
    done: {
      image: <CircleCheckIcon className="text-success size-12" strokeWidth={1.5} />,
      title: t('c:signed_out'),
      description: t('c:enjoy_your_day'),
    },
  }[status];

  return (
    <>
      {/* One live region across the states: a screen reader hears each change */}
      <div role="status">
        <AuthHeader {...header} />
      </div>
      {status === 'failed' && (
        <>
          <Button size="block" onClick={signOut}>
            {t('c:try_again')}
          </Button>
          <Button variant="glass" size="block" onClick={backToApp}>
            {t('c:back_to_resource', { resource: t('c:app') })}
          </Button>
        </>
      )}
      {!force && flushed && status === 'checking' && (
        <Suspense fallback={null}>
          <UnsavedEditsGate onChange={setUnsaved} open={asks && !canSignOut} onConfirm={() => setConfirmed(true)} onCancel={backToApp} />
        </Suspense>
      )}
    </>
  );
}
