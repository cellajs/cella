// review:unreviewed

import { BirdIcon, SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import type { TKey } from '~/lib/i18n-locales';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Button } from '~/modules/ui/button';

interface NoRowsProps {
  isFiltered?: boolean;
  onResetFilters?: () => void;
  /** Under the no-results title while the app shows it is offline: what a search on this device covered. */
  offlineNoResultsText?: TKey;
  /** Needs its own padding, like a `ContentPlaceholder`. */
  emptyContent?: ReactNode;
}

export function NoRows({ isFiltered, onResetFilters, offlineNoResultsText, emptyContent }: NoRowsProps) {
  const { t } = useTranslation();
  const offlineShown = useOfflineShown();

  const resource = t('c:result', { count: 2 });
  if (isFiltered) {
    return (
      <ContentPlaceholder
        icon={SearchIcon}
        title="c:no_resource_found"
        titleOptions={{ resource }}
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
  return emptyContent ?? <ContentPlaceholder icon={BirdIcon} title="c:no_resource_yet" titleOptions={{ resource }} />;
}
