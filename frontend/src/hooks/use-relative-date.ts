// review:flipvanhaaren status:reviewed (2026-12-12, 8f6ec8a8)

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type DateMiniOptions, dateMini, dateMiniKind, dayMs, hourMs, minuteMs, msFromNow } from '~/utils/date-mini';

const getDelay = (date: string, compact?: boolean) => {
  const age = -msFromNow(date);
  if (age < minuteMs) return 10_000;
  if (age < hourMs) return 30_000;
  // A date past a day stays put, a compact count goes on: "1d" turns "2d"
  if (age < dayMs || compact) return hourMs;
  return 0;
};

const describe = (date: string, options: DateMiniOptions) => ({ text: dateMini(date, options), kind: dateMiniKind(date, options) });

/**
 * `useRelativeDate` plus the text's `kind` ("now", a count or a date), for a sentence worded per kind.
 * @public
 */
export const useRelativeTime = (date: string, { ago, compact }: DateMiniOptions = {}) => {
  const { i18n } = useTranslation();
  const language = i18n.language;
  const [time, setTime] = useState(() => describe(date, { ago, compact }));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;

    const tick = () => {
      const next = describe(date, { ago, compact });
      setTime((current) => (current.text === next.text && current.kind === next.kind ? current : next));
      const delay = getDelay(date, compact);
      if (delay) timer = setTimeout(tick, delay);
    };

    tick();

    return () => clearTimeout(timer);
  }, [date, ago, compact, language]);

  return time;
};

export const useRelativeDate = (date: string, options?: DateMiniOptions) => useRelativeTime(date, options).text;
