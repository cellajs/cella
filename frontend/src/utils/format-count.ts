// review:reviewed by:flipvanhaaren (2026-12-12, 6e8d6768)

import i18n from 'i18next';

/** Compact count in the app's language, rounded down: 950, 1.5K, 21K, 1.2M in English. */
export const formatCount = (count: number): string =>
  new Intl.NumberFormat(i18n.language, { notation: 'compact', roundingMode: 'floor' }).format(count);
