// review:reviewed by:flipvanhaaren (2026-12-21, a33cd5db)

import { appConfig } from './config-builder/app-config.ts';

/** Values every translation may interpolate without its call site passing them: `{{appName}}`, `{{company}}`. */
export const i18nDefaultVariables = { appName: appConfig.name, company: appConfig.company.name };

/** A label as it reads mid-sentence: the first letter lowercased unless the label opens with an acronym ("API key"). */
export const lowercaseLabel = (value: unknown, lng?: string) => {
  const text = String(value);
  return /^\p{Lu}{2}/u.test(text) ? text : `${text.charAt(0).toLocaleLowerCase(lng)}${text.slice(1)}`;
};

/** Registers the template's formatters on an initialized i18next instance. */
export const addI18nFormatters = (formatter?: { add: (name: string, format: (value: unknown, lng?: string) => string) => void }) =>
  formatter?.add('lowercase', lowercaseLabel);
