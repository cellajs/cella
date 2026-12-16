// review:unreviewed

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { Suspense } from 'react';
import type { Attachment } from 'sdk';
import { hierarchy } from 'shared';
import { isTouchInteraction } from '~/lib/input-modality';
import { attachmentsCanonicalOptions, useAttachmentUpdateMutation } from '~/modules/attachment/query';
import { BlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';
import { saveDescription } from '~/modules/common/description/description-updater';
import { LazyCollaborativeBlockNote } from '~/modules/common/description/lazy-collaborative-blocknote';
import { MiddleCut } from '~/modules/common/middle-cut';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { useCan } from '~/modules/entities/use-can';
import { membersListQueryOptions } from '~/modules/memberships/query';
import type { Member } from '~/modules/memberships/types';
import { listRows } from '~/query/lists/list-data';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** Mention candidates come from the row's home channel, its deepest ancestor; with Yjs off, the mutation saves. */
function AttachmentDescriptionForm({ attachment: openedRow }: { attachment: Attachment }) {
  const { tenantId, organizationId } = openedRow;
  // Read live: the sheet content is built once, and the editor and the save compare with the stored text.
  const { data: liveRow } = useQuery({
    ...attachmentsCanonicalOptions({ tenantId, organizationId }),
    select: ({ results }) => results.find((item) => item.id === openedRow.id),
  });
  const attachment = liveRow ?? openedRow;
  const [deepest] = hierarchy.resolveNonNullAncestors('attachment', attachment);
  const homeId = deepest?.id ?? organizationId;
  const homeType = deepest?.type ?? 'organization';

  const can = useCan();
  const canEdit = can('update', 'attachment', attachment);
  // The home channel's ancestor ids are the attachment's own
  const readsPeople = can('read', 'user', { ...attachment, id: homeId, entityType: homeType });

  const membersQuery = useInfiniteQuery({
    ...membersListQueryOptions({ channelId: homeId, channelType: homeType, tenantId, organizationId }),
    enabled: readsPeople,
  });
  const members = listRows<Member>(membersQuery.data);

  const { mutate } = useAttachmentUpdateMutation(tenantId, organizationId);
  const onCommit = (description: string, collaborative: boolean) =>
    saveDescription('attachment', attachment, description, collaborative, (ops) => mutate({ id: attachment.id, ops }));

  // The stored text until the editor is live; `min-h-40` matches the editor to avoid a reflow on the swap.
  const waitingFallback = (
    <div className={cn('min-h-40', canEdit && 'pointer-events-none opacity-50 select-none')}>
      {attachment.description && (
        <Suspense fallback={null}>
          <BlockNoteFullHtml id={`blocknote-${attachment.id}-preview`} defaultValue={attachment.description} files={{ tenantId, organizationId }} />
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
        {...{ tenantId, organizationId, canEdit, onCommit, members, waitingFallback }}
      />
    </Suspense>
  );
}

/** The form reads the row live: a cached copy is enough to pass. */
export function openAttachmentDescriptionSheet(attachment: Attachment, triggerRef: TriggerRef) {
  sheeter.getState().create(
    <div className="container sm:pl-8">
      <AttachmentDescriptionForm attachment={attachment} />
    </div>,
    {
      id: `attachment-description-${attachment.id}`,
      triggerRef,
      side: 'right',
      className: tw('max-w-full lg:max-w-3xl'),
      title: <MiddleCut text={attachment.name} />,
      description: i18n.t('c:attachment_description.text'),
    },
  );
}
