// review:flipvanhaaren status:reviewed (2026-12-12, 75d41afa)

import { t } from 'i18next';
import { type BaseSyntheticEvent, createElement } from 'react';
import type { FieldError, FieldErrors, FieldValues, ValidateResult } from 'react-hook-form';
import { isTKey, type TKey } from '~/lib/i18n-locales';
import { toaster } from '~/modules/common/toaster/toaster';

/** Toasts the errors that no rendered field shows, or every error on a programmatic submit without an event. */
export const defaultOnInvalid = <TFieldValues extends FieldValues>(errors: FieldErrors<TFieldValues>, event?: BaseSyntheticEvent) => {
  if (Object.keys(errors).length === 0) return;
  console.error('Form validation failed', errors);

  // React clears `currentTarget` before an async validation ends; `target` stays set.
  const form = event && event.target instanceof HTMLFormElement ? event.target : undefined;
  const messages = collectMessages(errors, form);
  if (!messages.length) return;

  const description = createElement(
    'div',
    null,
    messages.map((message, i) => createElement('p', { key: i }, message)),
  );
  toaster.error(t('error:form.invalid_form'), { description });
};

const collectMessages = <TFieldValues extends FieldValues>(
  errors: FieldErrors<TFieldValues>,
  form: HTMLFormElement | undefined,
  parentFieldName?: string,
): string[] => {
  const messages: string[] = [];

  for (const [name, value] of Object.entries(errors)) {
    if (!value) continue;

    const fieldName = parentFieldName ? `${parentFieldName}.${name}` : name;
    const label = resolveFieldLabel(fieldName);

    if ('message' in value || 'type' in value || 'types' in value) {
      const error = value as FieldError;
      if (showsInline(form, fieldName)) continue;

      const fieldMessages = error.types ? Object.values(error.types) : [error.message];
      for (const message of fieldMessages) messages.push(`${label}: ${resolveErrorMessage(message)}`);
    } else {
      messages.push(...collectMessages(value as FieldErrors<TFieldValues>, form, fieldName));
    }
  }

  return messages;
};

/** True when the form renders an input of the field with a box, not `display: none`. */
const showsInline = (form: HTMLFormElement | undefined, fieldName: string) =>
  !!form && Array.from(form.querySelectorAll(`[name="${CSS.escape(fieldName)}"]`)).some((input) => input.getClientRects().length > 0);

const resolveFieldLabel = (fieldName: string): string => {
  const leaf = fieldName.slice(fieldName.lastIndexOf('.') + 1);
  const key = leaf.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const translated = t(`c:${key}` as TKey);
  // i18next returns the key itself for a missing translation
  return translated !== key && translated !== `c:${key}` ? translated : fieldName;
};

/** Zod's messages are already words (`formErrorMessage`); a `setError` may pass a translation key. */
const resolveErrorMessage = (message?: ValidateResult): string => {
  if (typeof message !== 'string' || !message) return t('error:form.not_accepted');
  return isTKey(message) ? t(message) : message;
};
