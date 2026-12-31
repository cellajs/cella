// review:reviewed by:flipvanhaaren (2026-12-12, 6e8d6768)

import i18n from 'i18next';

/** Compact count in the app's language, rounded down: 950, 1.5K, 21K, 1.2M in English. */
export const formatCount = (count: number): string =>
  new Intl.NumberFormat(i18n.language, { notation: 'compact', roundingMode: 'floor' }).format(count);

/** Every digit, grouped in the app's language: 12,345 in English. */
export const formatExactCount = (count: number): string => new Intl.NumberFormat(i18n.language).format(count);

/** A count this low shows every digit. */
export const shortCountFrom = 10_000;
