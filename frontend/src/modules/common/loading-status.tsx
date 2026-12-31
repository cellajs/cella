// review:unreviewed

import { useTranslation } from 'react-i18next';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';

const slowMs = 1000;

/** Tells a screen reader that a list still loads after a second. The region stands before its text: only a change is read. */
export function LoadingStatus() {
  const { t } = useTranslation();
  const slow = useDelayedFlag(true, slowMs);
  return (
    <div role="status" className="sr-only">
      {slow && t('c:loading')}
    </div>
  );
}
