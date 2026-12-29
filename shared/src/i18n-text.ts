// review:reviewed by:flipvanhaaren (2026-12-21, a33cd5db)

import { appConfig } from './config-builder/app-config.ts';

/** Values every translation may interpolate without its call site passing them: `{{appName}}`, `{{company}}`. */
export const i18nDefaultVariables = { appName: appConfig.name, company: appConfig.company.name };

/** A label as it reads mid-sentence: the first letter lowercased unless the label opens with an acronym ("API key"). */
export const lowercaseLabel = (value: unknown, lng?: string) => {
  const text = String(value);
  return /^\p{Lu}{2}/u.test(text) ? text : `${text.charAt(0).toLocaleLowerCase(lng)}${text.slice(1)}`;
};

/** A list total as it reads in text: exact below 1,000, from there rounded down with a plus ("4,000+"), and short from 10,000 ("19K+"). */
const listTotalText = (value: unknown, lng?: string) => {
  const total = Number(value);
  if (total >= 10_000) return `${new Intl.NumberFormat(lng, { notation: 'compact', roundingMode: 'floor' }).format(total)}+`;
  return total < 1000 ? total.toLocaleString(lng) : `${(Math.floor(total / 1000) * 1000).toLocaleString(lng)}+`;
};

/** Registers the template's formatters on an initialized i18next instance. */
export const addI18nFormatters = (formatter?: { add: (name: string, format: (value: unknown, lng?: string) => string) => void }) => {
  formatter?.add('lowercase', lowercaseLabel);
  formatter?.add('total', listTotalText);
};
