// review:unreviewed

import type { TFunction } from 'i18next';
import type { ResultCount } from '~/modules/common/search/types';

/** A list total as text: "5 members", from 1,000 rounded down ("4,000+ members"); with `found`, "5 members found", or "No members found" for none. */
export function countText(t: TFunction, { count, resource }: ResultCount, { found = false }: { found?: boolean } = {}) {
  if (found && count === 0) return t('c:no_resource_found', { resource: t(resource, { count: 2 }) });
  return t(found ? 'c:resource_total_found' : 'c:resource_total', { count, resource: t(resource, { count }) });
}
