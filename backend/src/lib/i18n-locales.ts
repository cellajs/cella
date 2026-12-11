// review status:unreviewed

import { toRuntimeNamespaces } from 'shared/locale-namespaces';
import enBackend from '../../../shared/locales/en/backend.json';
import enCommonApp from '../../../shared/locales/en/common.app.json';
import enCommon from '../../../shared/locales/en/common.json';
import enErrorApp from '../../../shared/locales/en/error.app.json';
import enError from '../../../shared/locales/en/error.json';

/** Every language the backend serves, loaded at boot; a language or a locale file an app adds goes here. */
export const locales = {
  en: toRuntimeNamespaces({
    backend: enBackend,
    common: enCommon,
    'common.app': enCommonApp,
    error: enError,
    'error.app': enErrorApp,
  }),
};
