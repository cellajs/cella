// review:unreviewed

import { BirdIcon, SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { IconComponent } from '~/modules/common/icons/types';
import { Button } from '~/modules/ui/button';

interface NoRowsProps {
  /** What the list holds: "No members found". */
  resource: TKey;
  isFiltered?: boolean;
  onResetFilters?: () => void;
  /** Under the no-results title while the app shows it is offline: what a search on this device covered. */
  offlineNoResultsText?: TKey;
  emptyIcon?: IconComponent;
  /** In place of "No <resource> yet". Needs its own padding, like a `ContentPlaceholder`. */
  emptyContent?: ReactNode;
}

export function NoRows({ resource, isFiltered, onResetFilters, offlineNoResultsText, emptyIcon = BirdIcon, emptyContent }: NoRowsProps) {
  const { t } = useTranslation();
  const offlineShown = useOfflineShown();

  const titleOptions = { resource: t(resource, { count: 0 }) };
  if (isFiltered) {
    return (
      <ContentPlaceholder
        icon={SearchIcon}
        title="c:no_resource_found"
        titleOptions={titleOptions}
        description={offlineShown ? offlineNoResultsText : undefined}
      >
        {onResetFilters && (
          <Button variant="secondary" onClick={onResetFilters}>
            {t('c:clear_all')}
          </Button>
        )}
      </ContentPlaceholder>
    );
  }
  return emptyContent ?? <ContentPlaceholder icon={emptyIcon} title="c:no_resource_yet" titleOptions={titleOptions} />;
}
