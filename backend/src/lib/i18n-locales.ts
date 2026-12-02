import { toRuntimeNamespaces } from 'shared/utils/locale-namespaces';
import enBackend from '../../../shared/locales/en/backend.json';
import enCommonApp from '../../../shared/locales/en/common.app.json';
import enCommon from '../../../shared/locales/en/common.json';
import enErrorApp from '../../../shared/locales/en/error.app.json';
import enError from '../../../shared/locales/en/error.json';
import nlBackend from '../../../shared/locales/nl/backend.json';
import nlCommonApp from '../../../shared/locales/nl/common.app.json';
import nlCommon from '../../../shared/locales/nl/common.json';
import nlErrorApp from '../../../shared/locales/nl/error.app.json';
import nlError from '../../../shared/locales/nl/error.json';

/** Every language the backend serves, all loaded at start. A language or a locale file an app adds goes here. */
export const locales = {
  en: toRuntimeNamespaces({
    backend: enBackend,
    common: enCommon,
    'common.app': enCommonApp,
    error: enError,
    'error.app': enErrorApp,
  }),
  nl: toRuntimeNamespaces({
    backend: nlBackend,
    common: nlCommon,
    'common.app': nlCommonApp,
    error: nlError,
    'error.app': nlErrorApp,
  }),
};
