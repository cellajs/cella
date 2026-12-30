// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { CircleAlertIcon, RefreshCwIcon } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { totpKeyQueryOptions, useCreateTotpMutation } from '~/modules/auth/account/query';
import { OneTimeCodeForm } from '~/modules/auth/methods/one-time-code-form';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { SecretBox } from '~/modules/common/secret-box';
import { Button } from '~/modules/ui/button';

/** The setup key's `totp-setup` cookie lives 5 minutes; the setup expires the setup key slightly before, to avoid a race. */
const keyExpiryMs = 4.5 * 60 * 1000;

interface TotpSetupProps {
  onDone?: () => void;
  onCancel?: () => void;
}

/** Without `onDone` or `onCancel`, the setup closes the overlay that holds it. */
export function TotpSetup({ onDone, onCancel }: TotpSetupProps) {
  const { t } = useTranslation();
  const overlay = useOverlayClose();

  const [formVersion, setFormVersion] = useState(0);
  const [expiredUri, setExpiredUri] = useState<string | null>(null);

  const { data, refetch, isFetching } = useSuspenseQuery(totpKeyQueryOptions());
  const { mutate: createTotp, isPending } = useCreateTotpMutation();

  // Runs per key: a wrong code leaves the expiry timer running, and a refreshed key restarts it.
  useEffect(() => {
    const timer = setTimeout(() => setExpiredUri(data.totpUri), keyExpiryMs);
    return () => clearTimeout(timer);
  }, [data.totpUri]);

  const closeSetup = () => overlay?.close();

  // A wrong code remounts the form, so the code must be entered again.
  const onSubmit = (body: { code: string }) =>
    createTotp(body, { onSuccess: onDone ?? closeSetup, onError: () => setFormVersion((version) => version + 1) });

  const triggerRef = useRef<HTMLButtonElement>(null);

  const openManualKey = () =>
    dialoger.getState().create(<SecretBox value={data.manualKey} />, {
      id: 'totp-manual-key',
      triggerRef,
      title: t('c:totp_manual'),
      description: t('c:totp_manual.text'),
      className: 'sm:max-w-md',
    });

  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground flex items-start justify-center gap-2 text-sm font-normal">
        <span className="flex h-lh shrink-0 items-center">
          <CircleAlertIcon className="text-warning size-3.5" />
        </span>
        <span>
          <KeyedTrans t={t} i18nKey="c:totp_manual_link" components={{ key_anchor: <InlineLinkButton ref={triggerRef} onClick={openManualKey} /> }} />
        </span>
      </p>

      <QRCodeSVG className="mx-auto mt-3 mb-6 border-8 border-white" value={data.totpUri} size={275} />
      {expiredUri === data.totpUri ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <p className="text-muted-foreground text-sm">{t('c:totp_qr_expired.text')}</p>
          <Button variant="secondary" loading={isFetching} onClick={() => refetch()}>
            <RefreshCwIcon className="size-3.5" />
            {t('c:refresh')}
          </Button>
        </div>
      ) : (
        <OneTimeCodeForm key={formVersion} label={t('c:totp_verify')} onSubmit={onSubmit} loading={isPending} onCancel={onCancel ?? closeSetup} />
      )}
    </div>
  );
}
