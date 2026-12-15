// review:reviewed by:flipvanhaaren (2026-12-12, 75d41afa)

import { t } from 'i18next';
import { type BaseSyntheticEvent, createElement } from 'react';
import type { FieldError, FieldErrors, FieldValues, ValidateResult } from 'react-hook-form';
import { isTKey } from '~/lib/i18n-locales';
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

const isFieldError = (value: object): value is FieldError => 'message' in value || 'type' in value || 'types' in value;

const collectMessages = (errors: FieldErrors, form: HTMLFormElement | undefined, parentFieldName?: string): string[] => {
  const messages: string[] = [];

  for (const [name, value] of Object.entries(errors)) {
    if (!value) continue;

    const fieldName = parentFieldName ? `${parentFieldName}.${name}` : name;
    const label = resolveFieldLabel(fieldName);

    if (isFieldError(value)) {
      if (showsInline(form, fieldName)) continue;

      const fieldMessages = value.types ? Object.values(value.types) : [value.message];
      for (const message of fieldMessages) messages.push(`${label}: ${resolveErrorMessage(message)}`);
    } else {
      messages.push(...collectMessages(value as FieldErrors, form, fieldName));
    }
  }

  return messages;
};

/** True when the form renders an input or the `FormItem` of the field with a box, not `display: none`. */
const showsInline = (form: HTMLFormElement | undefined, fieldName: string) =>
  !!form &&
  Array.from(form.querySelectorAll(`[name="${CSS.escape(fieldName)}"], #${CSS.escape(`${fieldName.toLowerCase()}-form-item-container`)}`)).some(
    (element) => element.getClientRects().length > 0,
  );

const resolveFieldLabel = (fieldName: string): string => {
  const leaf = fieldName.slice(fieldName.lastIndexOf('.') + 1);
  const key = leaf.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  const namespaced = `c:${key}`;
  return isTKey(namespaced) ? t(namespaced) : fieldName;
};

/** Zod's messages are already words (`formErrorMessage`); a `setError` may pass a translation key. */
const resolveErrorMessage = (message?: ValidateResult): string => {
  if (typeof message !== 'string' || !message) return t('error:form.not_accepted');
  return isTKey(message) ? t(message) : message;
};
