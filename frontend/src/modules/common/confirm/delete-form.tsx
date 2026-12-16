// review:unreviewed

import { TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { ConfirmForm, type ConfirmFormProps } from '~/modules/common/confirm/confirm-form';

interface DeleteFormProps extends Omit<ConfirmFormProps, 'label' | 'variant'> {
  resource?: TKey;
  count?: number;
  /** Interpolated with `resource`. */
  label?: TKey;
}

export function DeleteForm({ resource, count, label = resource ? 'c:delete_resource' : 'c:delete', icon = TrashIcon, ...props }: DeleteFormProps) {
  const { t } = useTranslation();

  return <ConfirmForm variant="destructive" label={t(label, { resource: resource && t(resource, { count }) })} icon={icon} {...props} />;
}
