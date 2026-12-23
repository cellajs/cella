// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { InfoIcon, TrashIcon, UploadIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { DeleteAttachments } from '~/modules/attachment/delete-attachments';
import { useCanUploadAttachments } from '~/modules/attachment/helpers/use-can-upload-attachments';
import { attachmentsCanonicalOptions } from '~/modules/attachment/query';
import type { AttachmentsTableProps } from '~/modules/attachment/table/attachments-table';
import { useAttachmentKindFilter } from '~/modules/attachment/table/use-attachment-kind-filter';
import { useAttachmentsUploadDialog } from '~/modules/attachment/table/use-attachments-upload-dialog';
import type { AttachmentsSearch } from '~/modules/attachment/types';
import { AlertBanner } from '~/modules/common/alerter/alert-banner';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import { useCan } from '~/modules/entities/use-can';
import { countOpenShares, useShareFilter } from '~/modules/share/use-share-filter';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type AttachmentsTableBarProps = AttachmentsTableProps & BaseTableBarProps<Attachment, AttachmentsSearch>;

export function AttachmentsTableBar({ channel, selection, searchVars, filters, setSearch, columnState, queryKey }: AttachmentsTableBarProps) {
  const { t } = useTranslation();
  const canUpload = useCanUploadAttachments(channel);
  const { open, keptCount } = useAttachmentsUploadDialog(channel);
  const can = useCan();

  const organizationId = channelOrganizationId(channel);
  const kindFilter = useAttachmentKindFilter({
    tenantId: channel.tenantId,
    organizationId,
    value: searchVars.kinds,
    onChange: (kinds) => setSearch({ kinds }),
  });
  const { data: sharedCount } = useQuery({ ...attachmentsCanonicalOptions({ tenantId: channel.tenantId, organizationId }), select: countOpenShares });
  const shareFilter = useShareFilter({ count: sharedCount, value: searchVars.shared, onChange: (shared) => setSearch({ shared }) });

  const deleteButtonRef = useRef<HTMLButtonElement>(null);

  const total = useListQueryTotal(queryKey);
  // The edit hint shows from the first answer with rows: a search or sort that waits for its answer never hides it.
  const [hasRows, setHasRows] = useState(false);
  if (!hasRows && total) setHasRows(true);

  const deletable = selection.rows.filter((row) => can('delete', 'attachment', row));

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-attachments',
      triggerRef: deleteButtonRef,
      resource: 'c:attachment',
      count: deletable.length,
      content: <DeleteAttachments attachments={deletable} onDeleted={selection.clear} />,
    });

  return (
    <TableBarShell
      {...{ filters, searchVars, total, queryKey }}
      viewMenu={columnState}
      resource="c:attachment"
      searchName="attachmentSearch"
      searchFilters={{ groups: [...kindFilter.groups, ...shareFilter.groups], chips: [...kindFilter.chips, ...shareFilter.chips] }}
      allowOfflineSearch
      action={canUpload ? { icon: UploadIcon, label: t('c:upload'), badge: keptCount, onClick: () => open() } : undefined}
      selection={selection}
      selectionActions={
        deletable.length > 0 && (
          <TableBarButton
            ref={deleteButtonRef}
            variant="destructive"
            onClick={confirmDelete}
            badge={deletable.length < selection.rows.length ? deletable.length : undefined}
            icon={TrashIcon}
            label={t('c:delete')}
          />
        )
      }
      after={
        hasRows && (
          <AlertBanner id="edit_attachment" variant="info" className="mb-4" icon={InfoIcon} animate>
            {t('c:edit_attachment.text')}
          </AlertBanner>
        )
      }
    />
  );
}
