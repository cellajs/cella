// review:unreviewed

import type { Attachment, BatchCreateAttachmentsData, ShareAttachmentData, UpdateAttachmentData } from 'sdk';
import { batchCreateAttachments, batchDeleteAttachments, batchUpdateAttachments, shareAttachment, unshareAttachment, updateAttachment } from 'sdk';
import { zBatchCreateAttachmentsBody, zBatchUpdateAttachmentsBody } from 'sdk/zod.gen';
import type { EntityIdColumnKey, HomeChannelType } from 'shared';
import type { QueryOrgContext } from '~/query/types';
import type { CreateVariables, DeleteVariables, UpdateVariables } from '~/query/writes/mutation-variables';
import type { QueuedUpdateItem } from '~/query/writes/send-queued-updates';

type CreateAttachmentItem = BatchCreateAttachmentsData['body'][number];
/** Id keys of the ancestors below the organization that can home an attachment; null means org-homed. */
type HomeIdKey = EntityIdColumnKey<HomeChannelType<'attachment'>>;
/** Fields a create body leaves out where the row holds null; a strict ancestor stays `string`, so an optimistic row validates. */
type RowNullableKey = 'linkCard' | 'groupId' | 'convertedContentType' | HomeIdKey;

export type CreateAttachmentInput = (Omit<CreateAttachmentItem, RowNullableKey> & Partial<Pick<Attachment, RowNullableKey>>)[];
type UpdateAttachmentFields = UpdateAttachmentData['body']['ops'];

export type CreateAttachmentVars = CreateVariables<CreateAttachmentInput[number]>;
type UpdateAttachmentFullVars = UpdateVariables<UpdateAttachmentFields>;
export type UpdateAttachmentVars = Pick<UpdateAttachmentFullVars, 'id' | 'ops'>;
export type DeleteAttachmentVars = DeleteVariables<Attachment>;

export async function createAttachmentsMutationFn({ organizationId, data }: CreateAttachmentVars) {
  const body = data.map((item) =>
    zBatchCreateAttachmentsBody.element.parse(Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null))),
  );
  return batchCreateAttachments({ path: { organizationId }, body });
}

export const updateAttachmentMutationFn = async ({ organizationId, id, ops, stx }: UpdateAttachmentFullVars) =>
  updateAttachment({ path: { organizationId, attachmentId: id }, body: { ops, stx } });

/** Parses the body before sending it: the items are read untyped from queued variables. */
export const batchUpdateAttachmentsMutationFn = async ({ organizationId, items }: QueryOrgContext & { items: QueuedUpdateItem[] }) =>
  batchUpdateAttachments({ path: { organizationId }, body: zBatchUpdateAttachmentsBody.parse(items) });

export const deleteAttachmentsMutationFn = async ({ organizationId, rows }: DeleteAttachmentVars) =>
  batchDeleteAttachments({ path: { organizationId }, body: { ids: rows.map((row) => row.id) } });

export type ShareAttachmentVars = QueryOrgContext & { id: string } & ShareAttachmentData['body'];

// Its options hold no `syncWriteOptions`: the persister stores no share to replay.
export const shareAttachmentMutationFn = async ({ organizationId, id, shareEndsAt }: ShareAttachmentVars) =>
  shareAttachment({ path: { organizationId, attachmentId: id }, body: { shareEndsAt } });

export const unshareAttachmentMutationFn = async ({ organizationId, id }: QueryOrgContext & { id: string }) =>
  unshareAttachment({ path: { organizationId, attachmentId: id } });
