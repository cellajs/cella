import * as a11yAddonAnnotations from '@storybook/addon-a11y/preview';
import { setProjectAnnotations } from '@storybook/react-vite';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { addI18nFormatters } from 'shared/i18n-text';
import { beforeAll, vi } from 'vitest';
import * as projectAnnotations from './preview';

i18n.use(initReactI18next).init({
  lng: 'en',
  resources: { en: { translation: {} } },
  interpolation: { escapeValue: false },
});
addI18nFormatters(i18n.services.formatter);

const annotations = setProjectAnnotations([a11yAddonAnnotations, projectAnnotations]);

// Silence noisy console output during tests; errors stay visible.
console.info = vi.fn();
console.debug = vi.fn();
console.log = vi.fn();
console.warn = vi.fn();

beforeAll(annotations.beforeAll);
