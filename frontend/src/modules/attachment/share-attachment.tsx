// review:unreviewed

import i18n from 'i18next';
import type { Attachment } from 'sdk';
import { useAttachmentShareMutation, useAttachmentUnshareMutation, useCachedAttachment } from '~/modules/attachment/query';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { ShareLinkForm } from '~/modules/share/share-link-form';

function ShareAttachment({ attachment }: { attachment: Attachment }) {
  const row = useCachedAttachment(attachment.id) ?? attachment;
  const { tenantId, organizationId, id } = row;
  const { mutateAsync: share } = useAttachmentShareMutation();
  const { mutateAsync: unshare } = useAttachmentUnshareMutation();

  return (
    <ShareLinkForm
      row={row}
      share={(shareEndsAt) =>
        share({ tenantId, organizationId, id, shareEndsAt }).then(({ link, attachment: written }) => ({ link, updatedAt: written.updatedAt }))
      }
      unshare={() => unshare({ tenantId, organizationId, id })}
    />
  );
}

export const openShareAttachmentDialog = (attachment: Attachment, triggerRef: TriggerRef) =>
  dialoger.getState().create(<ShareAttachment attachment={attachment} />, {
    id: `share-attachment-${attachment.id}`,
    triggerRef,
    className: 'sm:max-w-xl',
    title: i18n.t('c:share.link'),
    description: <NamedText i18nKey="c:share.link.text" name={attachment.name} />,
  });
