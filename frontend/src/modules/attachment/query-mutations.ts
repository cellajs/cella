import type { Attachment, BatchCreateAttachmentsData, UpdateAttachmentData } from 'sdk';
import { batchCreateAttachments, batchDeleteAttachments, batchUpdateAttachments, shareAttachment, unshareAttachment, updateAttachment } from 'sdk';
import { zBatchCreateAttachmentsBody, zBatchUpdateAttachmentsBody } from 'sdk/zod.gen';
import { appConfig, type EntityIdColumnKey, type HomeChannelType, hierarchy } from 'shared';
import type { QueuedUpdateItem } from '~/query/offline/batched-update';
import type { CreateVariables, DeleteVariables, UpdateVariables } from '~/query/offline/mutation-variables';
import { createStxForUpdate } from '~/query/offline/stx-utils';
import type { QueryOrgContext } from '~/query/types';

type CreateAttachmentItem = BatchCreateAttachmentsData['body'][number];
/** Id keys of the sub-organization ancestors an app homes attachments under (none in cella); null means org-homed. */
type PlacementKey = EntityIdColumnKey<HomeChannelType<'attachment'>>;
const placementKeys: readonly string[] = hierarchy
  .getOrderedAncestors('attachment')
  .filter((type) => type !== 'organization')
  .map((type) => appConfig.entityIdColumnKeys[type]);

// Placement keys keep the row's own nullability: a strict ancestor stays `string`, so an optimistic row validates.
export type CreateAttachmentInput = (Omit<CreateAttachmentItem, 'stx' | PlacementKey> & Partial<Pick<Attachment, PlacementKey>>)[];
type UpdateAttachmentFields = UpdateAttachmentData['body']['ops'];
export type UpdateAttachmentVars = { id: string; ops: UpdateAttachmentFields };

export type CreateAttachmentVars = CreateVariables<CreateAttachmentInput[number]>;
export type UpdateAttachmentFullVars = UpdateVariables<UpdateAttachmentFields>;
export type DeleteAttachmentVars = DeleteVariables<Attachment>;

/** The keys a create row takes. An edit of any other field, such as the description, cannot fold into a queued create. */
export const attachmentCreateKeys = Object.keys(zBatchCreateAttachmentsBody.element.shape);

export async function createAttachmentsMutationFn({ tenantId, organizationId, data, stx }: CreateAttachmentVars) {
  const body = data.map((item) => {
    const row: Record<string, unknown> = { ...item, stx };
    for (const key of placementKeys) if (row[key] == null) delete row[key];
    return zBatchCreateAttachmentsBody.element.parse(row);
  });
  return batchCreateAttachments({ path: { tenantId, organizationId }, body });
}

export const updateAttachmentMutationFn = async ({ tenantId, organizationId, id, ops, stx }: UpdateAttachmentFullVars) =>
  updateAttachment({ path: { tenantId, organizationId, attachmentId: id }, body: { ops, stx } });

/** Parses the body before sending it: the items are read untyped from queued variables. */
export const batchUpdateAttachmentsMutationFn = async ({ tenantId, organizationId, items }: QueryOrgContext & { items: QueuedUpdateItem[] }) =>
  batchUpdateAttachments({ path: { tenantId, organizationId }, body: zBatchUpdateAttachmentsBody.parse(items) });

export const deleteAttachmentsMutationFn = async ({ tenantId, organizationId, rows, stx }: DeleteAttachmentVars) =>
  batchDeleteAttachments({ path: { tenantId, organizationId }, body: { ids: rows.map((row) => row.id), stx } });

/** `shareEndsAt` left out keeps the end of a share that runs. */
export type ShareAttachmentVars = QueryOrgContext & { id: string; shareEndsAt?: string | null };

// A share never queues: its stx is minted as the request leaves, which is when the edit is made. Its variables carry
// none, and the persister stores no share to replay.
export const shareAttachmentMutationFn = async ({ tenantId, organizationId, id, shareEndsAt }: ShareAttachmentVars) =>
  shareAttachment({ path: { tenantId, organizationId, attachmentId: id }, body: { shareEndsAt, stx: createStxForUpdate() } });

export const unshareAttachmentMutationFn = async ({ tenantId, organizationId, id }: QueryOrgContext & { id: string }) =>
  unshareAttachment({ path: { tenantId, organizationId, attachmentId: id }, body: { stx: createStxForUpdate() } });
