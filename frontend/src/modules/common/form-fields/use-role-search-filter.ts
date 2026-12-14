// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { appConfig, EntityRole } from 'shared';
import { oneValueFilter } from '~/modules/common/search-chips/filter-group';
import type { SearchFilters } from '~/modules/common/search-chips/types';

interface RoleSearchFilterOptions<V extends EntityRole | (typeof appConfig.systemRoles)[number]> {
  /** A channel entity's roles (`hierarchy.getRoles`) or `appConfig.systemRoles`. */
  roles: readonly V[];
  value?: V;
  /** No role selected reads and writes `undefined`. */
  onChange: (value?: V) => void;
}

export function useRoleSearchFilter<V extends EntityRole | (typeof appConfig.systemRoles)[number]>({
  roles,
  value,
  onChange,
}: RoleSearchFilterOptions<V>): SearchFilters {
  const { t } = useTranslation();
  const { group, chips } = oneValueFilter({
    key: 'role',
    label: t('c:role'),
    options: roles.map((role) => ({ value: role, label: t(role) })),
    value,
    onChange,
  });
  return { groups: [group], chips };
}
