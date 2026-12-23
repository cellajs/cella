// review:unreviewed

import type { Attachment } from 'sdk';
import { useAttachmentShareMutation, useAttachmentUnshareMutation, useCachedAttachment } from '~/modules/attachment/query';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { productLink } from '~/modules/entities/product-link';
import { openShareDialog } from '~/modules/share/share-dialog';
import { ShareLinkForm } from '~/modules/share/share-link-form';

function ShareAttachment({ attachment }: { attachment: Attachment }) {
  const row = useCachedAttachment(attachment.id) ?? attachment;
  const { tenantId, organizationId, id } = row;
  const { mutateAsync: share } = useAttachmentShareMutation();
  const { mutateAsync: unshare } = useAttachmentUnshareMutation();

  return (
    <ShareLinkForm
      row={row}
      link={productLink('attachment', row)}
      share={(shareEndsAt) => share({ tenantId, organizationId, id, shareEndsAt })}
      unshare={() => unshare({ tenantId, organizationId, id })}
    />
  );
}

export const openShareAttachmentDialog = (attachment: Attachment, triggerRef: TriggerRef) =>
  openShareDialog({
    entityType: 'attachment',
    rowId: attachment.id,
    name: attachment.name,
    triggerRef,
    content: <ShareAttachment attachment={attachment} />,
  });
