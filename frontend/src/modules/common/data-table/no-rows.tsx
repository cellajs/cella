// review:unreviewed

import { BirdIcon, SearchIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Button } from '~/modules/ui/button';

interface NoRowsProps {
  isFiltered?: boolean;
  onResetFilters?: () => void;
  isFetching?: boolean;
  /** Needs its own padding, like a `ContentPlaceholder`. */
  emptyContent?: ReactNode;
}

export function NoRows({ isFiltered, onResetFilters, isFetching, emptyContent }: NoRowsProps) {
  const { t } = useTranslation();
  if (isFetching) return null;

  const resource = t('c:results');
  if (isFiltered) {
    return (
      <ContentPlaceholder icon={SearchIcon} title="c:no_resource_found" titleOptions={{ resource }}>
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
