// review status:unreviewed

import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { attachmentCreateOptions, attachmentDeleteOptions, prepareAttachmentDelete } from '~/modules/attachment/query';
import type { AttachmentPlacement } from '~/modules/attachment/types';
import { queryClient } from '~/query/query-client';
import { untilHeldForUpdate } from '~/query/writes/mutation-retry';
import { createStxForCreate } from '~/query/writes/stx';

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
    /** Absent when the organization is home. */
    placement?: AttachmentPlacement;
    /** True for uploads into an unpublished document: they stay the uploader's until a host publishes them. */
    draft?: boolean;
  },
): Promise<void> {
  if (!attachments.length) return Promise.resolve();
  const data = attachments.map((attachment) => ({ ...attachment, ...placement, draft }));
  const mutation = queryClient.getMutationCache().build(queryClient, attachmentCreateOptions);
  const created = mutation.execute({ tenantId, organizationId, data, stx: createStxForCreate() }).then(() => {});
  // The mutation's onError already reports a failed create.
  created.catch(() => {});
  // Offline, the create stays paused until its replay: the caller waits only until the create is queued.
  if (!onlineManager.isOnline()) return Promise.resolve();
  // A create that waits for this page's update replays after the reload, as a paused one does.
  return Promise.race([created, untilHeldForUpdate(queryClient, mutation)]);
}

/** Deletes the rows no document took, through the queued delete. */
export function discardAttachments(attachments: Attachment[], { tenantId, organizationId }: { tenantId: string; organizationId: string }) {
  const variables = prepareAttachmentDelete({ tenantId, organizationId }, attachments);
  if (!variables) return;
  const mutation = queryClient.getMutationCache().build(queryClient, attachmentDeleteOptions);
  mutation.execute(variables).catch(() => {});
}
