// review:reviewed by:flipvanhaaren (2026-12-16, f04ddb4d)

import i18n, { type InitOptions } from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import { appConfig } from 'shared';
import { addI18nFormatters, i18nDefaultVariables } from 'shared/i18n-text';
import { z } from 'zod';
import { env } from '~/env';
import { formErrorMessage } from '~/lib/form-error-message';
import { lazyLocaleBackend, locales } from '~/lib/i18n-locales';

/** Bundles the default language; the others load as lazy hashed chunks. */
const initOptions: InitOptions = {
  resources: locales,
  debug: env.VITE_DEBUG_I18N,
  ns: ['c', 'about', 'error'],
  partialBundledLanguages: true,
  supportedLngs: appConfig.languageCodes,
  load: 'languageOnly',
  fallbackLng: appConfig.defaultLanguageCode,
  interpolation: {
    escapeValue: false, // `t()` returns text, which React escapes
    defaultVariables: i18nDefaultVariables,
  },
  react: {
    useSuspense: false,
    // `Trans` parses its translation as markup, so it escapes interpolated values; it decodes entities after parsing
    transDefaultProps: { tOptions: { interpolation: { escapeValue: true } } },
  },
  defaultNS: 'c',
  // Locale files are flat: a dot is part of the key
  keySeparator: false,
};

i18n.use(lazyLocaleBackend).use(LanguageDetector).use(initReactI18next);

// The page declares the language its text is in, so screen readers pronounce it right; an unsupported pick falls back
i18n.on('languageChanged', (language) => {
  if (typeof document !== 'undefined') document.documentElement.lang = i18n.resolvedLanguage ?? language;
});

i18n.init(initOptions);
addI18nFormatters(i18n.services.formatter);

// A message set on a schema still wins.
z.config({ customError: formErrorMessage });
