// review status:unreviewed

import process from 'node:process';
import i18n, { type InitOptions } from 'i18next';
import { appConfig } from 'shared';
import { addI18nFormatters, i18nDefaultVariables } from 'shared/i18n-text';
import { locales } from '#/lib/i18n-locales';

const initOptions: InitOptions = {
  resources: locales,
  // `AppError` brings this module into the cdc and yjs bundles, which lack the secrets `env` validates at boot.
  // biome-ignore lint/style/noProcessEnv: see above
  debug: process.env.DEBUG === 'true',
  ns: ['backend', 'c', 'error'],
  supportedLngs: appConfig.languageCodes,
  load: 'languageOnly',
  fallbackLng: appConfig.defaultLanguageCode,
  interpolation: {
    // Texts go into JSON responses; the email templates escape through their own instance.
    escapeValue: false,
    defaultVariables: i18nDefaultVariables,
  },
  defaultNS: 'backend',
  // The locale files are flat: a dot is part of a key, never a path into nested objects
  keySeparator: false,
};

i18n.init(initOptions);
addI18nFormatters(i18n.services.formatter);

export { i18n };
