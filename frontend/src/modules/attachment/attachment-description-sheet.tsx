// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { Suspense } from 'react';
import type { Attachment } from 'sdk';
import { isTouchInteraction } from '~/lib/input-modality';
import { attachmentsCanonicalOptions, useAttachmentUpdateMutation } from '~/modules/attachment/query';
import { LazyBlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import { saveDescription } from '~/modules/common/description/description-updater';
import { LazyCollaborativeBlockNote } from '~/modules/common/description/lazy-collaborative-blocknote';
import { MiddleCut } from '~/modules/common/middle-cut';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { useCan } from '~/modules/entities/use-can';
import { useMentionMembers } from '~/modules/memberships/use-mention-members';
import { ThreadObserver } from '~/modules/notification/thread-observer';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

export const descriptionSheetIdPrefix = 'attachment-description-';

/** The form reads the row live: a cached copy is enough to pass. */
export function openAttachmentDescriptionSheet(attachment: Attachment, triggerRef: TriggerRef) {
  sheeter.getState().create(
    <div className="container sm:pl-8">
      <ThreadObserver threadId={attachment.id} />
      <AttachmentDescriptionForm attachment={attachment} />
    </div>,
    {
      id: `${descriptionSheetIdPrefix}${attachment.id}`,
      triggerRef,
      side: 'right',
      className: tw('max-w-full lg:max-w-3xl'),
      title: <MiddleCut text={attachment.name} />,
      description: i18n.t('c:attachment_description.text'),
    },
  );
}

/** With Yjs off, the mutation saves. */
function AttachmentDescriptionForm({ attachment: openedRow }: { attachment: Attachment }) {
  const { organizationId } = openedRow;
  // Read live: the sheet content is built once, and the editor and the save compare with the stored text.
  const { data: liveRow } = useQuery({
    ...attachmentsCanonicalOptions({ organizationId }),
    select: ({ results }) => results.find((item) => item.id === openedRow.id),
  });
  const attachment = liveRow ?? openedRow;

  const can = useCan();
  const canEdit = can('update', 'attachment', attachment);
  const members = useMentionMembers('attachment', attachment);

  const { mutate } = useAttachmentUpdateMutation(organizationId);
  const onCommit = (description: string, collaborative: boolean) =>
    saveDescription('attachment', attachment, description, collaborative, (ops) => mutate({ id: attachment.id, ops }));

  // The stored text until the editor is live; `min-h-40` matches the editor to avoid a reflow on the swap.
  const waitingFallback = (
    <div className={cn('min-h-40', canEdit && 'pointer-events-none opacity-50 select-none')}>
      {attachment.description && (
        <Suspense fallback={null}>
          <LazyBlockNoteFullHtml id={`blocknote-${attachment.id}-preview`} defaultValue={attachment.description} files={{ organizationId }} />
        </Suspense>
      )}
    </div>
  );

  // The same fallback covers the editor's code loading: opening the sheet shows one fallback, not two.
  return (
    <Suspense fallback={waitingFallback}>
      <LazyCollaborativeBlockNote
        entityType="attachment"
        entityId={attachment.id}
        description={attachment.description}
        autoFocus={canEdit && !isTouchInteraction()}
        className="min-h-40"
        trailingBlock
        {...{ organizationId, canEdit, onCommit, members, waitingFallback }}
      />
    </Suspense>
  );
}
