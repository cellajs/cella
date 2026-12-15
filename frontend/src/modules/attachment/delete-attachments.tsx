// review:unreviewed

import type { Attachment } from 'sdk';
import { useAttachmentDeleteMutation } from '~/modules/attachment/query';
import { DeleteItems, type DeleteItemsProps } from '~/modules/common/confirm/delete-items';

interface DeleteAttachmentsProps extends Pick<DeleteItemsProps<Attachment, Attachment[]>, 'onDeleted'> {
  attachments: Attachment[];
}

export function DeleteAttachments({ attachments, ...props }: DeleteAttachmentsProps) {
  // All attachments share one organization: the first one's ids stand for all.
  const mutation = useAttachmentDeleteMutation(attachments[0].tenantId, attachments[0].organizationId);

  // The rows leave the list at once; a refusal puts them back with a toast.
  return <DeleteItems items={attachments} mutation={mutation} toVariables={(items) => items} resource="c:attachment" optimistic {...props} />;
}
