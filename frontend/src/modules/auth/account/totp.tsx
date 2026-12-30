// review:unreviewed

import { onlineManager, useSuspenseQuery } from '@tanstack/react-query';
import { RotateCcwKeyIcon, TrashIcon } from 'lucide-react';
import { Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { meAuthQueryOptions, useDeleteTotpMutation } from '~/modules/auth/account/query';
import { TotpSetup } from '~/modules/auth/account/totp-setup';
import { ensureStepUp } from '~/modules/auth/step-up/step-up';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { RelativeDate } from '~/modules/common/relative-date';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { Skeleton } from '~/modules/ui/skeleton';
import { useCurrentUser } from '~/modules/user/user-store';
import { dateShort } from '~/utils/format-date';

export function Totp() {
  const { t } = useTranslation();

  const user = useCurrentUser();
  const totp = useSuspenseQuery(meAuthQueryOptions()).data.totp;
  const { mutate: deleteTotp, isPending } = useDeleteTotpMutation();

  const triggerRef = useRef<HTMLButtonElement>(null);

  const openTotpSetup = async () => {
    // The key request and the code check need a stepped-up session: the user steps up before the setup opens.
    const steppedUp = await ensureStepUp('enroll').then(
      () => true,
      () => false,
    );
    if (!steppedUp) return;

    dialoger.getState().create(
      <Suspense fallback={<Skeleton className="mx-auto my-3 size-72.75" />}>
        <TotpSetup />
      </Suspense>,
      {
        id: 'totp-setup',
        title: t('c:setup_resource', { resource: t('c:totp') }),
        description: t('c:totp_qr.text'),
        triggerRef,
        className: 'sm:max-w-md',
        drawerOnMobile: false,
      },
    );
  };

  const handleDeleteTotp = () => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.delete_authenticator');
    deleteTotp();
  };

  if (!totp)
    return (
      <div className="mb-8">
        <Button ref={triggerRef} variant="secondary" className="max-sm:w-full" onClick={openTotpSetup}>
          <RotateCcwKeyIcon />
          {t('c:setup_resource', { resource: t('c:totp') })}
        </Button>
      </div>
    );

  return (
    <div className="mb-8">
      <ExpandableTile
        value="totp"
        icon={<RotateCcwKeyIcon />}
        title={t('c:totp')}
        meta={
          totp.lastUsedAt ? (
            <>
              {t('c:last_used')} <RelativeDate date={totp.lastUsedAt} />
            </>
          ) : (
            t('c:never_used')
          )
        }
        details={
          <>
            <ExpandableTileDetail label={t('c:created_at')}>{dateShort(totp.createdAt)}</ExpandableTileDetail>
            {totp.lastUsedAt && <ExpandableTileDetail label={t('c:last_used')}>{dateShort(totp.lastUsedAt)}</ExpandableTileDetail>}
          </>
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              className="max-sm:w-full"
              loading={isPending}
              disabled={user.mfaRequired}
              onClick={handleDeleteTotp}
            >
              <TrashIcon />
              {t('c:delete')}
            </Button>
            {user.mfaRequired && <p className="text-muted-foreground text-sm">{t('c:totp_locked.text')}</p>}
          </>
        }
      />
    </div>
  );
}
