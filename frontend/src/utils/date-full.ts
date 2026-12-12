// review:flipvanhaaren status:reviewed (2026-12-12, 2ac27435)

import i18n from 'i18next';
import { clockTime } from '~/utils/date-short';

/** A full timestamp in the active language: "Thursday, Aug 20, 2026, 14:32". */
export const dateFull = (date?: string | null | Date) => {
  if (!date) return null;
  const local = new Date(date);
  const day = local.toLocaleDateString(i18n.language, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  return `${day}, ${clockTime(local)}`;
};
