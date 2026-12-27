// review:unreviewed

import i18n, { t } from 'i18next';
import { upperFirst } from '~/utils/upper-first';

const secondMs = 1e3;
export const minuteMs = 6e4;
export const hourMs = 36e5;
export const dayMs = 864e5;
const weekMs = 7 * dayMs;
const yearMs = 31536e6;
const monthMs = yearMs / 12;

const timeUnits = [
  ['year', yearMs],
  ['month', monthMs],
  ['week', weekMs],
  ['day', dayMs],
  ['hour', hourMs],
  ['minute', minuteMs],
  ['second', secondMs],
] as const;

/** The largest unit `ms` reaches, or a second below one. */
const unitOf = (ms: number) => timeUnits.find(([, unitMs]) => ms >= unitMs) ?? timeUnits[timeUnits.length - 1];

const monthAndDay = { month: 'short', day: 'numeric' } as const;

export interface DateMiniOptions {
  /** Reads a counted value as `c:time_ago`, such as "3h ago". */
  ago?: boolean;
  /** Counts past a day too: "2d", "3w", "4mo", "2y". */
  compact?: boolean;
}

type DateMiniKind = 'now' | 'count' | 'date';

/** Milliseconds from now to `date`, negative for a past date. */
export const msFromNow = (date: string | number) => new Date(date).getTime() - Date.now();

/** A compact date and what its text reads: "now", a count ("3h") or a date ("Sep 23"). */
export const describeDateMini = (startDate: string, { ago, compact }: DateMiniOptions = {}): { text: string; kind: DateMiniKind } => {
  const diff = Math.abs(msFromNow(startDate));
  if (diff <= secondMs) return { text: t('c:time_mini.now'), kind: 'now' };
  if (diff >= dayMs && !compact) {
    const year = diff < yearMs ? undefined : 'numeric';
    return { text: new Date(startDate).toLocaleDateString(i18n.language, { ...monthAndDay, year }), kind: 'date' };
  }

  // 28 and 29 days still read 4w: 1mo starts where a month has passed
  const [unit, unitMs] = unitOf(diff);
  const count = t(`c:time_mini.${unit}s`, { count: Math.floor(diff / unitMs) });
  return { text: ago ? t('c:time_ago', { time: count }) : count, kind: 'count' };
};

/**
 * `describeDateMini` as text alone.
 * @public
 */
export const dateMini = (startDate: string, options?: DateMiniOptions) => describeDateMini(startDate, options).text;

/** Distance from now in words, for inside a sentence: "3 hours ago", "in 2 days", "yesterday". */
export const dateRelative = (date: string | number) => {
  const diff = msFromNow(date);
  const [unit, unitMs] = unitOf(Math.abs(diff));
  return new Intl.RelativeTimeFormat(i18n.language, { numeric: 'auto' }).format(Math.round(diff / unitMs), unit);
};

/** The local time on a 24-hour clock: "9:05", "20:29". */
export const clockTime = (date: Date) => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;

/** Days since the epoch on the local calendar: two dates subtract to whole days across a clock change. */
const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / dayMs;

/**
 * 'minute' reads "Today, 20:29", "Monday, 20:29", "Sep 23, 20:29", and "Sep 23, 2024" past about 3 months.
 * 'day' reads "tomorrow", "Sep 23", and "Sep 23, 2024" outside this year: it fills a slot inside a sentence.
 * A caller that shows it alone, such as a table cell, wraps it in `upperFirst`.
 */
export const dateShort = (date?: string | number | null | Date, precision: 'day' | 'minute' = 'minute') => {
  if (!date) return null;
  const local = new Date(date);
  const now = new Date();
  const { language } = i18n;
  const days = calendarDay(local) - calendarDay(now);
  const months = (local.getFullYear() - now.getFullYear()) * 12 + local.getMonth() - now.getMonth();
  const showsTime = precision === 'minute';
  const format = (options: Intl.DateTimeFormatOptions) => local.toLocaleDateString(language, options);

  let day: string;
  if (Math.abs(days) <= 1) day = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days, 'day');
  else if (showsTime && Math.abs(days) < 7) day = format({ weekday: 'long' });
  else if (showsTime ? Math.abs(months) <= 3 : local.getFullYear() === now.getFullYear()) day = format(monthAndDay);
  else return format({ ...monthAndDay, year: 'numeric' });

  if (!showsTime) return day;
  return `${upperFirst(day)}, ${clockTime(local)}`;
};

const withClock = (date: Date, options: Intl.DateTimeFormatOptions) => `${date.toLocaleDateString(i18n.language, options)}, ${clockTime(date)}`;

/** A date with its year and the time, never "Today": "Aug 20, 2026, 14:32". */
export const dateStamp = (date?: string | number | null | Date) => (date ? withClock(new Date(date), { ...monthAndDay, year: 'numeric' }) : null);

/** A full timestamp in the active language: "Thursday, Aug 20, 2026, 14:32". */
export const dateFull = (date?: string | null | Date) =>
  date ? withClock(new Date(date), { weekday: 'long', ...monthAndDay, year: 'numeric' }) : null;
