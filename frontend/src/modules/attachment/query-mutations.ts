// review:unreviewed

import type { Attachment, BatchCreateAttachmentsData, UpdateAttachmentData } from 'sdk';
import { batchCreateAttachments, batchDeleteAttachments, batchUpdateAttachments, shareAttachment, unshareAttachment, updateAttachment } from 'sdk';
import { zBatchCreateAttachmentsBody, zBatchUpdateAttachmentsBody } from 'sdk/zod.gen';
import { appConfig, type EntityIdColumnKey, type HomeChannelType, hierarchy } from 'shared';
import type { QueryOrgContext } from '~/query/types';
import type { QueuedUpdateItem } from '~/query/writes/batched-update';
import type { CreateVariables, DeleteVariables, UpdateVariables } from '~/query/writes/mutation-variables';
import { createStxForUpdate } from '~/query/writes/stx';

type CreateAttachmentItem = BatchCreateAttachmentsData['body'][number];
/** Id keys of the ancestors below the organization that can home an attachment; null means org-homed. */
type HomeIdKey = EntityIdColumnKey<HomeChannelType<'attachment'>>;
const homeIdKeys: readonly string[] = hierarchy
  .getOrderedAncestors('attachment')
  .filter((type) => type !== 'organization')
  .map((type) => appConfig.entityIdColumnKeys[type]);

// Home id keys and `linkCard` keep the row's own nullability: a strict ancestor stays `string`, so an optimistic row validates.
export type CreateAttachmentInput = (Omit<CreateAttachmentItem, 'stx' | 'linkCard' | HomeIdKey> &
  Partial<Pick<Attachment, 'linkCard' | HomeIdKey>>)[];
type UpdateAttachmentFields = UpdateAttachmentData['body']['ops'];
export interface UpdateAttachmentVars {
  id: string;
  ops: UpdateAttachmentFields;
}

export type CreateAttachmentVars = CreateVariables<CreateAttachmentInput[number]>;
type UpdateAttachmentFullVars = UpdateVariables<UpdateAttachmentFields>;
export type DeleteAttachmentVars = DeleteVariables<Attachment>;

export async function createAttachmentsMutationFn({ tenantId, organizationId, data, stx }: CreateAttachmentVars) {
  const body = data.map((item) => {
    const row: Record<string, unknown> = { ...item, stx };
    for (const key of [...homeIdKeys, 'linkCard']) if (row[key] == null) delete row[key];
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

/** Without `shareEndsAt`, a running share keeps its end date. */
export interface ShareAttachmentVars extends QueryOrgContext {
  id: string;
  shareEndsAt?: string | null;
}

// Minting the stx here is minting it at the edit: a share never queues.
// Its variables carry no stx: the persister stores no share to replay.
export const shareAttachmentMutationFn = async ({ tenantId, organizationId, id, shareEndsAt }: ShareAttachmentVars) =>
  shareAttachment({ path: { tenantId, organizationId, attachmentId: id }, body: { shareEndsAt, stx: createStxForUpdate() } });

export const unshareAttachmentMutationFn = async ({ tenantId, organizationId, id }: QueryOrgContext & { id: string }) =>
  unshareAttachment({ path: { tenantId, organizationId, attachmentId: id }, body: { stx: createStxForUpdate() } });
