// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { attachmentKindOf, attachmentKinds } from 'shared/file-kind';
import { filterAttachments } from '~/modules/attachment/attachments-rows';
import { attachmentKindView } from '~/modules/attachment/helpers/attachment-kind';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import type { AttachmentsSearch } from '~/modules/attachment/types';
import { countOptions } from '~/modules/common/search/count-options';
import { manyValuesFilter } from '~/modules/common/search/filter-group';
import type { SearchFilters } from '~/modules/common/search/types';
import { countOpenShares, useShareFilter } from '~/modules/share/use-share-filter';

interface AttachmentSearchFiltersOptions {
  organizationId: string;
  search: AttachmentsSearch;
  setSearch: (values: Partial<AttachmentsSearch>) => void;
}

/** Every filter of the attachments search field: the kinds the organization holds, and sharing. */
export function useAttachmentSearchFilters({ organizationId, search, setSearch }: AttachmentSearchFiltersOptions): SearchFilters {
  const { t } = useTranslation();
  const { data } = useQuery(attachmentsCanonicalOptions({ organizationId }));
  const rows = data?.results ?? [];

  const ofAnyKind = new Set(filterAttachments(rows, { ...search, kinds: [] }));
  const kindCounts = countOptions(
    rows,
    ({ contentType, filename }) => [attachmentKindOf(contentType, filename)],
    (row) => !ofAnyKind.has(row),
  );
  // A picked kind keeps its option after its last row goes.
  const offered = attachmentKinds.filter((kind) => kindCounts.has(kind) || search.kinds.includes(kind));

  const kindFilter = manyValuesFilter({
    key: 'kinds',
    label: t('c:type'),
    options: offered.map((kind) => {
      const { icon: Icon, label } = attachmentKindView(kind);
      return { value: kind, label: t(label), icon: <Icon />, chipIcon: <Icon />, count: kindCounts.get(kind) ?? 0 };
    }),
    values: search.kinds,
    onChange: (kinds) => setSearch({ kinds }),
  });

  const shareFilter = useShareFilter({
    count: countOpenShares({ results: filterAttachments(rows, { ...search, shared: undefined }) }),
    value: search.shared,
    onChange: (shared) => setSearch({ shared }),
  });

  return { groups: [kindFilter.group, ...shareFilter.groups], chips: [...kindFilter.chips, ...shareFilter.chips] };
}
