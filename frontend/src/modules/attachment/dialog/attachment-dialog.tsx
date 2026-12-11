// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useMatch, useNavigate, useSearch } from '@tanstack/react-router';
import { FlameKindlingIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AttachmentViewer, type CarouselItemData } from '~/modules/attachment/attachment-viewer';
import { attachmentDialogParam, attachmentGroupParam, clearAttachmentDialogFromUrl } from '~/modules/attachment/dialog/params';
import { type ResolvableItem, useResolvedAttachments } from '~/modules/attachment/hooks/use-resolved-attachments';
import { attachmentQueryOptions, useGroupAttachments } from '~/modules/attachment/query';
import { CloseButton } from '~/modules/common/close-button';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { useDialoger } from '~/modules/common/dialoger/use-dialoger';
import { Spinner } from '~/modules/common/spinner';
import { Button } from '~/modules/ui/button';

export function AttachmentDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const removeDialog = useDialoger((state) => state.remove);
  // Primitive selects: the match object is rebuilt on every carousel URL write.
  const tenantId = useMatch({ from: '/_app/$tenantId/$organizationSlug', shouldThrow: false, select: (m) => m.params.tenantId });
  const organizationId = useMatch({ from: '/_app/$tenantId/$organizationSlug', shouldThrow: false, select: (m) => m.context.organizationId });

  const groupId = useSearch({ strict: false, select: (s) => s[attachmentGroupParam] });

  // Read once: carousel URL writes must not re-render this component.
  const [initialAttachmentId] = useState(() => new URLSearchParams(window.location.search).get(attachmentDialogParam) ?? '');

  // Once the carousel has rendered, never fall back to the spinner: Embla and <img> stay mounted across refetches.
  const [carouselShown, setCarouselShown] = useState(false);

  const groupAttachments = useGroupAttachments(tenantId, organizationId, groupId);

  // Covers a page reload where the list cache is not populated when the dialog opens.
  const { data: singleAttachment, isLoading: isLoadingSingle } = useQuery({
    ...attachmentQueryOptions(tenantId ?? '', organizationId ?? '', initialAttachmentId),
    enabled: !!tenantId && !!organizationId && !!initialAttachmentId && !groupAttachments,
  });

  const awaitingContext = !tenantId || !organizationId;

  // Wait for group data: growing from 1 item to N reinits Embla and flashes other slides.
  const awaitingGroup = !!groupId && !groupAttachments;

  const attachments: ResolvableItem[] = groupAttachments ?? [singleAttachment ?? { id: initialAttachmentId }];

  const { items: resolvedItems, isLoading, errorIds } = useResolvedAttachments(attachments);

  const index = resolvedItems.findIndex(({ id }) => id === initialAttachmentId);
  const itemIndex = index === -1 ? 0 : index;

  // The URL names the shown slide; with no slide left, the dialog closes
  const selectItem = (item: CarouselItemData | undefined) => {
    if (!item) {
      clearAttachmentDialogFromUrl();
      removeDialog();
      return;
    }
    navigate({ to: '.', replace: true, resetScroll: false, search: (prev) => ({ ...prev, [attachmentDialogParam]: item.id }) });
  };

  const blocking = isLoading || awaitingContext || awaitingGroup || isLoadingSingle;
  if (blocking && !carouselShown) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!resolvedItems.length || errorIds.includes(initialAttachmentId)) {
    return (
      <>
        <div className="bg-background/60 absolute top-0 left-0 z-20 flex w-full justify-end p-3 backdrop-blur-xs">
          <CloseButton onClick={() => removeDialog()} className="-my-1 shrink-0" />
        </div>
        <ContentPlaceholder icon={FlameKindlingIcon} title="error:not_found.text">
          <Button variant="secondary" onClick={() => removeDialog()}>
            {t('c:close')}
          </Button>
        </ContentPlaceholder>
      </>
    );
  }

  if (!carouselShown) setCarouselShown(true);
  return <AttachmentViewer items={resolvedItems} itemIndex={itemIndex} onSelect={selectItem} />;
}
