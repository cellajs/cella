// review:unreviewed

import { HistoryIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SearchRecentRemoveButton } from '~/modules/common/search/search-buttons';
import { SearchRowIcon } from '~/modules/common/search/search-row-icon';
import { ComboboxGroup, ComboboxGroupLabel, ComboboxItem } from '~/modules/ui/combobox';

/** A picked history row, which re-runs its query in place. */
export interface HistoryEntry {
  type: 'history';
  value: string;
}

export const isHistoryEntry = (selection: object): selection is HistoryEntry => 'type' in selection && selection.type === 'history';

/** Each row shows its index: typing the index into the empty input picks the row. */
export function SearchHistoryGroup({ searches, onRemove }: { searches: string[]; onRemove: (value: string) => void }) {
  const { t } = useTranslation();

  return (
    <ComboboxGroup className="p-1">
      <ComboboxGroupLabel className="px-3">{t('c:history')}</ComboboxGroupLabel>
      {searches.map((search, index) => (
        <ComboboxItem key={search} value={{ type: 'history', value: search } satisfies HistoryEntry} className="group/recent justify-between">
          <div className="flex min-w-0 items-center gap-2">
            <SearchRowIcon>
              <HistoryIcon className="text-muted-foreground size-4 shrink-0" />
            </SearchRowIcon>
            <span className="truncate font-medium">{search}</span>
          </div>
          <div className="flex items-center">
            <span className="text-muted-foreground mx-3 text-xs max-sm:hidden">{index}</span>
            <SearchRecentRemoveButton onRemove={() => onRemove(search)} />
          </div>
        </ComboboxItem>
      ))}
    </ComboboxGroup>
  );
}
