import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { attachmentCreateOptions, attachmentDeleteOptions, prepareAttachmentDelete } from '~/modules/attachment/query';
import { createStxForCreate } from '~/query/offline/stx-utils';
import { queryClient } from '~/query/query-client';

/** Uses the upload table's queued create to keep a block's id pointing at a row. */
export function persistAttachments(
  attachments: Attachment[],
  {
    tenantId,
    organizationId,
    placement,
    draft,
  }: {
    tenantId: string;
    organizationId: string;
    /** Only the deepest home channel's id (the server derives ancestors); absent when the organization is home. */
    placement?: Record<string, string | null | undefined>;
    /** True for uploads into an unpublished document: they stay the uploader's until a host publishes them. */
    draft?: boolean;
  },
): Promise<void> {
  if (!attachments.length) return Promise.resolve();
  const data = attachments.map((attachment) => ({ ...attachment, ...placement, draft }));
  const mutation = queryClient.getMutationCache().build(queryClient, attachmentCreateOptions(queryClient));
  const created = mutation.execute({ tenantId, organizationId, data, stx: createStxForCreate() }).then(() => {});
  // The mutation's onError already reports a failed create.
  created.catch(() => {});
  // Offline, the create stays paused until its replay: the caller waits only until the create is queued.
  return onlineManager.isOnline() ? created : Promise.resolve();
}

/** Deletes the rows no document took, through the queued delete. */
export function discardAttachments(attachments: Attachment[], { tenantId, organizationId }: { tenantId: string; organizationId: string }) {
  const prepared = prepareAttachmentDelete(queryClient, { tenantId, organizationId }, attachments);
  if (prepared.kind !== 'run') return;
  const mutation = queryClient.getMutationCache().build(queryClient, attachmentDeleteOptions(queryClient));
  mutation.execute(prepared.vars).catch(() => {});
}
