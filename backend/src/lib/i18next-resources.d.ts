// review status:unreviewed

import type { LocaleResources } from '../../../shared/locales/resources.gen';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'backend';
    // Matches the runtime `keySeparator` option in `i18n.ts`.
    keySeparator: false;
    parseInterpolation: false;
    resources: Pick<LocaleResources, 'backend' | 'c' | 'error'>;
  }
}
