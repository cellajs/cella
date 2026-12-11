// review status:unreviewed

import { ServerOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Alert, AlertDescription, AlertTitle } from '~/modules/ui/alert';

export function ServerUnavailableAlert() {
  const { t } = useTranslation();

  return (
    <Alert variant="destructive" className="soft-border-strong border-2">
      <ServerOffIcon />
      <AlertTitle>{t('c:server_unreachable')}</AlertTitle>
      <AlertDescription>{t('c:server_unreachable.text')}</AlertDescription>
    </Alert>
  );
}
