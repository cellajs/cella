// review:unreviewed

import { ServerOffIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useServerDown } from '~/lib/server-down-store';
import { Alert, AlertDescription } from '~/modules/ui/alert';

/** A dismissed down alert stays hidden until the outage ends. */
export function DownAlert() {
  const { t } = useTranslation();
  const isServerDown = useServerDown();
  const [isDismissed, setIsDismissed] = useState(false);

  if (!isServerDown && isDismissed) setIsDismissed(false);

  if (!isServerDown || isDismissed) return null;

  return (
    <div className="pointer-events-auto fixed right-4 left-4 z-2000 max-sm:top-4 sm:bottom-4">
      <Alert variant="destructive" onClose={() => setIsDismissed(true)} className="soft-border-strong shadow-floating">
        <ServerOffIcon />
        {/* The title sits in the description to keep the bar one line high. */}
        <AlertDescription>
          <span className="font-bold">{t('c:server_unreachable')}</span>
          <span className="mx-2">&#183;</span>
          {t('c:server_unreachable.text')}
        </AlertDescription>
      </Alert>
    </div>
  );
}
