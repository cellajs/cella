import { onlineManager } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { attachmentCreateOptions, attachmentQueryKeys } from '~/modules/attachment/query';
import { prepareProductDelete } from '~/query/offline/prepare-delete';
import { createStxForCreate, createStxForDelete } from '~/query/offline/stx-utils';
import { queryClient } from '~/query/query-client';

/** Persists attachments through the upload table's queued create, so a block's id never points at no row; resolves once created, or at once while offline. */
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
    /** The deepest home channel id only (ancestors are server-derived); omitted = org-homed. The fields a create accepts follow the hierarchy (`placementFieldsSchema`). */
    placement?: Record<string, string | null | undefined>;
    /** True for uploads into a document that is not published yet: they stay the uploader's until a host publishes them. */
    draft?: boolean;
  },
): Promise<void> {
  if (!attachments.length) return Promise.resolve();
  const data = attachments.map((attachment) => ({ ...attachment, ...placement, draft }));
  const mutation = queryClient.getMutationCache().build(queryClient, attachmentCreateOptions(queryClient));
  const created = mutation.execute({ tenantId, organizationId, data, stx: createStxForCreate() }).then(() => {});
  // The mutation's onError already reports a failed create.
  created.catch(() => {});
  // Offline the create waits paused for its replay: queued is as far as a caller waits
  return onlineManager.isOnline() ? created : Promise.resolve();
}

/** Deletes rows no document took through the queued delete, its defaults as the attachment module sets them: a create still on the device goes without a request. */
export function discardAttachments(attachments: Attachment[], { tenantId, organizationId }: { tenantId: string; organizationId: string }) {
  const prepared = prepareProductDelete(queryClient, attachmentQueryKeys, attachmentQueryKeys.list.org(organizationId), attachments, (rows) => ({
    tenantId,
    organizationId,
    rows,
    stx: createStxForDelete(),
  }));
  if (prepared.kind !== 'run') return;
  const mutation = queryClient.getMutationCache().build(queryClient, { mutationKey: attachmentQueryKeys.delete });
  mutation.execute(prepared.vars).catch(() => {});
}
