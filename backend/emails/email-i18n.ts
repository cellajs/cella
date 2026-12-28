// review:reviewed by:flipvanhaaren (2026-12-13, 32aeaf53)

import i18next from 'i18next';
import { appConfig } from 'shared';
import { addI18nFormatters, i18nDefaultVariables } from 'shared/i18n-text';
import { locales } from '#/lib/i18n-locales';

/** The email templates' i18next instance; values are HTML-escaped by default: markup goes in the translation. */
const emailI18n = i18next.createInstance();

emailI18n.init({
  resources: locales,
  ns: ['backend', 'c', 'error'],
  supportedLngs: appConfig.languageCodes,
  load: 'languageOnly',
  fallbackLng: appConfig.defaultLanguageCode,
  interpolation: { escapeValue: true, defaultVariables: i18nDefaultVariables },
  defaultNS: 'backend',
  keySeparator: false,
});
addI18nFormatters(emailI18n.services.formatter);

/** For a subject line, preview or JSX text, which the header or the renderer escapes: a second escape shows `&amp;`. */
export const plainText = { interpolation: { escapeValue: false } } as const;

export { emailI18n };
