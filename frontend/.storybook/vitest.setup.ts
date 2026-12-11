// review status:unreviewed

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { addI18nFormatters } from 'shared/i18n-text';
import { vi } from 'vitest';

i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
});
addI18nFormatters(i18n.services.formatter);

// Silence noisy console output during tests; errors stay visible.
console.info = vi.fn();
console.debug = vi.fn();
console.log = vi.fn();
console.warn = vi.fn();
