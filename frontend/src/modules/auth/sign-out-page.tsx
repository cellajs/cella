// review:unreviewed

import { useRouter, useSearch } from '@tanstack/react-router';
import { CircleCheckIcon, CloudOffIcon } from 'lucide-react';
import { Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { reportUnanswered, settleOrReport } from '~/lib/monitoring';
import { AuthHeader } from '~/modules/auth/auth-header';
import { endSession } from '~/modules/auth/end-session';
import type { UnsavedEdit } from '~/modules/auth/unsaved-edits-dialog';
import { Spinner } from '~/modules/common/spinner';
import { flushYjsStore } from '~/modules/common/yjs/stored-docs';
import { Button } from '~/modules/ui/button';
import { lazyNamed } from '~/utils/lazy-named';
import { longWaitMs, shortWaitMs } from '~/utils/waits';

const loadUnsavedEdits = () => import('~/modules/auth/unsaved-edits-dialog');
const UnsavedEditsGate = lazyNamed(loadUnsavedEdits, 'UnsavedEditsGate');
// Loads with this page: a slow connection still leaves the unsaved-edits list time to answer.
void loadUnsavedEdits().catch(() => {});

/**
 * Signs out after asking while edits no server holds would go with the session; `force` skips the question.
 * An unsaved-edits list that answers too late counts as empty: no read on this device keeps the session alive.
 */
export function SignOutPage() {
  const { t } = useTranslation();
  const router = useRouter();

  const { force, redirect } = useSearch({ from: '/_public/auth/sign-out' });

  const [status, setStatus] = useState<'checking' | 'ending' | 'failed' | 'done'>(force ? 'ending' : 'checking');

  // Edits still queued for the store are written first, so the list holds them.
  const [flushed, setFlushed] = useState(!!force);
  useEffect(() => {
    if (!force) void settleOrReport('sign_out.yjs_flush', shortWaitMs, flushYjsStore()).then(() => setFlushed(true));
  }, [force]);

  const [unsaved, setUnsaved] = useState<UnsavedEdit[]>();
  const [confirmed, setConfirmed] = useState(false);
  const canSignOut = !!force || confirmed || unsaved?.length === 0;

  useEffect(() => {
    if (force || !flushed || unsaved) return;
    const timer = setTimeout(() => {
      reportUnanswered('sign_out.unsaved_check', longWaitMs);
      setUnsaved([]);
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
            {t('c:go_to_app')}
          </Button>
        </>
      )}
      {!force && flushed && status === 'checking' && (
        <Suspense fallback={null}>
          <UnsavedEditsGate onChange={setUnsaved} open={!canSignOut} onConfirm={() => setConfirmed(true)} onCancel={backToApp} />
        </Suspense>
      )}
    </>
  );
}
