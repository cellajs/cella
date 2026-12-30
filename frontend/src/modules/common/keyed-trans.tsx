// review:unreviewed

import type { TFunction } from 'i18next';
import type { ReactElement } from 'react';
import { Trans } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';

interface KeyedTransProps {
  i18nKey: TKey;
  t?: TFunction;
  count?: number;
  values?: Record<string, unknown>;
  components?: readonly ReactElement[] | Record<string, ReactElement>;
}

export function KeyedTrans({ i18nKey, ...props }: KeyedTransProps) {
  // `as never`: the prop already checks the key, and Trans cannot represent the union of all keys a second time
  return <Trans {...props} i18nKey={i18nKey as never} />;
}
