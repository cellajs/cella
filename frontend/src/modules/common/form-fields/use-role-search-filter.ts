// review status:unreviewed

import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType, hierarchy } from 'shared';
import { oneValueFilter } from '~/modules/common/search-chips/filter-group';
import type { SearchFilters } from '~/modules/common/search-chips/types';

interface RoleSearchFilterOptions {
  /** Offers this channel entity's roles; absent offers the system roles. */
  entityType?: ChannelEntityType;
  value?: string;
  /** No role selected reads and writes `undefined`. */
  onChange: (value?: string) => void;
}

export function useRoleSearchFilter({ entityType, value, onChange }: RoleSearchFilterOptions): SearchFilters {
  const { t } = useTranslation();
  const roles = entityType ? hierarchy.getRoles(entityType) : appConfig.systemRoles;
  const { group, chips } = oneValueFilter({
    key: 'role',
    label: t('c:role'),
    options: roles.map((role) => ({ value: role, label: t(role) })),
    value,
    onChange,
  });
  return { groups: [group], chips };
}
