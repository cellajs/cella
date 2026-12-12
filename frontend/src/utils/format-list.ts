// review:flipvanhaaren status:reviewed (2026-12-12, 905053dc)

import i18n from 'i18next';

export const formatList = (items: string[], type: Intl.ListFormatType = 'conjunction') => new Intl.ListFormat(i18n.language, { type }).format(items);
