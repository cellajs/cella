// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { type AttachmentKind, attachmentKindOf, attachmentKinds } from 'shared/file-kind';
import { attachmentKindView } from '~/modules/attachment/helpers/attachment-kind';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import { manyValuesFilter } from '~/modules/common/search/filter-group';
import type { SearchFilters } from '~/modules/common/search/types';

/** Counts the organization's rows per kind; defined outside the hook to keep `select` stable. */
function selectKindCounts({ results }: { results: Attachment[] }) {
  const counts: Partial<Record<AttachmentKind, number>> = {};
  for (const { contentType, filename } of results) {
    const kind = attachmentKindOf(contentType, filename);
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
}

interface AttachmentKindFilterOptions {
  tenantId: string;
  organizationId: string;
  /** The kinds picked; none lists every kind. */
  value: AttachmentKind[];
  onChange: (kinds: AttachmentKind[]) => void;
}

/** Type filter for the attachments search field: the kinds the organization holds, each with its count; several picked kinds widen each other. */
export function useAttachmentKindFilter({ tenantId, organizationId, value, onChange }: AttachmentKindFilterOptions): SearchFilters {
  const { t } = useTranslation();
  const { data: counts } = useQuery({ ...attachmentsCanonicalOptions({ tenantId, organizationId }), select: selectKindCounts });

  // A picked kind keeps its option after its last row goes.
  const offered = attachmentKinds.filter((kind) => counts?.[kind] || value.includes(kind));

  const { group, chips } = manyValuesFilter({
    key: 'kinds',
    label: t('c:type'),
    options: offered.map((kind) => {
      const { icon: Icon, label } = attachmentKindView(kind);
      return { value: kind, label: t(label), icon: <Icon />, chipIcon: <Icon />, count: counts?.[kind] ?? 0 };
    }),
    values: value,
    onChange,
  });
  return { groups: [group], chips };
}
