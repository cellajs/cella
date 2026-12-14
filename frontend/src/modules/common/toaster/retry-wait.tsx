// review:unreviewed

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface RetryWaitProps {
  /** Timestamp (ms) at which the restriction ends. */
  until: number;
}

export function RetryWait({ until }: RetryWaitProps): string {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  const over = now >= until;

  useEffect(() => {
    if (over) return;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [over]);

  return over ? t('c:retry_now') : t('c:retry_in_minutes', { count: Math.ceil((until - now) / 60_000) });
}
