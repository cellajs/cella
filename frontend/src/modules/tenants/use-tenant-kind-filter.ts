// review:unreviewed

import { useTranslation } from 'react-i18next';
import { type TenantKind, tenantKindValues } from 'shared';
import { manyValuesFilter } from '~/modules/common/search/filter-group';
import type { SearchFilters } from '~/modules/common/search/types';
import { kindOptionClass } from '~/modules/tenants/tenant-kind';

interface TenantKindFilterOptions {
  /** The kinds picked; none reads as the kinds the app lists by default. */
  value: TenantKind[];
  onChange: (kinds: TenantKind[]) => void;
}

/** Tenant kind filter for a list's search field; several picked kinds widen each other. */
export function useTenantKindFilter({ value, onChange }: TenantKindFilterOptions): SearchFilters {
  const { t } = useTranslation();
  const { group, chips } = manyValuesFilter({
    key: 'kind',
    label: t('c:kind'),
    options: tenantKindValues.map((kind) => ({ value: kind, label: t(`c:${kind}`), className: kindOptionClass(kind) })),
    values: value,
    onChange,
  });
  return { groups: [group], chips };
}
