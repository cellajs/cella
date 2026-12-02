import i18n, { type ParseKeys } from 'i18next';
import { localeFilesOf, toRuntimeNamespaces } from 'shared/utils/locale-namespaces';
import enAbout from '../../../shared/locales/en/about.json';
import enCommonApp from '../../../shared/locales/en/common.app.json';
import enCommon from '../../../shared/locales/en/common.json';
import enErrorApp from '../../../shared/locales/en/error.app.json';
import enError from '../../../shared/locales/en/error.json';

/** Any valid translation key: bare `c` keys plus `c:`/`about:`/`error:` prefixed ones, per i18next-resources.d.ts. */
export type TKey = ParseKeys;

/** A string with a translation in a loaded namespace, such as a key a server or a `setError` sends. */
export const isTKey = (key: string): key is TKey => i18n.exists(key);

export const locales = {
  en: toRuntimeNamespaces({
    about: enAbout,
    common: enCommon,
    'common.app': enCommonApp,
    error: enError,
    'error.app': enErrorApp,
  }),
};

/** Every locale file as a lazy module, so each language ships as a hashed chunk the service worker precaches. */
const localeModules = import.meta.glob<Record<string, string>>('../../../shared/locales/*/*.json', { import: 'default' });

const loadNamespace = (language: string, namespace: string): Promise<Record<string, string>> =>
  localeModules[`../../../shared/locales/${language}/${namespace}.json`]?.() ?? Promise.resolve({});

/** i18next backend over the lazy locale modules; a namespace that merges several files loads and merges them. */
export const lazyLocaleBackend = {
  type: 'backend' as const,
  init: () => {},
  read: (language: string, namespace: string, callback: (error: unknown, resources: Record<string, string> | boolean) => void) => {
    Promise.all(localeFilesOf(namespace).map((file) => loadNamespace(language, file)))
      .then((files) => callback(null, Object.assign({}, ...files)))
      .catch((error) => callback(error, false));
  },
};

if (import.meta.hot) {
  import.meta.hot.accept((newModule) => {
    if (!newModule?.locales) return;
    const updated = newModule.locales as typeof locales;
    for (const [language, namespaces] of Object.entries(updated)) {
      for (const [namespace, resources] of Object.entries(namespaces)) {
        i18n.addResourceBundle(language, namespace, resources, true, true);
      }
    }
    // Trigger react-i18next re-render
    i18n.emit('languageChanged', i18n.language);
  });
}
