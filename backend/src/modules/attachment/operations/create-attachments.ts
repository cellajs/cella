// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { uploadStorage } from 'shared/upload-visibility';
import type { OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { buildStx } from '#/core/stx';
import { tenantWrite } from '#/db/tenant-transaction';
import { servedRow } from '#/db/utils/served-columns';
import { dispatchMutation } from '#/lib/mutation-bus';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { type AttachmentModel, attachmentsTable, type InsertAttachmentModel } from '#/modules/attachment/attachment-db';
import { insertAttachments } from '#/modules/attachment/attachment-queries';
import { type AttachmentResponse, attachmentContract, type attachmentCreateManyStxBodySchema } from '#/modules/attachment/attachment-schema';
import { namesUploaderStorage } from '#/modules/attachment/helpers/storage-key';
import { storedFileSize } from '#/modules/attachment/helpers/stored-file';
import { insertWithinTenantQuota } from '#/modules/tenants/quota-lock';
import { resolveRowHome } from '#/permissions/product-home';
import { answerCreate, splitReplayedItems } from '#/utils/idempotency';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

const served = (rows: AttachmentModel[]) => rows.map((row) => servedRow(attachmentsTable, row));

/**
 * Creates a batch of attachments; an id neither created nor the caller's existing row goes in `refusedIds`.
 * @returns `created` is true when this request inserted a row; a replayed item comes back as its stored row.
 * @throws AppError 403 `restrict_by_app` past the tenant's attachment quota.
 * @throws AppError 400 `storage_key` for a key outside the uploader's prefix.
 * @throws AppError 400 `missing_object` for a key that names no stored object.
 */
export async function createAttachmentsOp(
  ctx: OrgContext,
  rawInput: z.infer<typeof attachmentCreateManyStxBodySchema>,
): Promise<{ results: AttachmentResponse[]; refusedIds: string[]; created: boolean }> {
  const input = await attachmentContract.normalizeCreateItems(ctx, rawInput);
  const { organization } = ctx.var;

  const { replayed, fresh } = await splitReplayedItems(ctx, attachmentsTable, input);
  if (fresh.length === 0) return { results: await withActorRefs(ctx, served(replayed)), refusedIds: [], created: false };

  const now = getIsoDate();
  // The upload template decides the bucket, never the client: a row names only storage its upload used.
  const storage = uploadStorage('attachment');
  // The backend later signs these keys: they must name the caller's uploads, checked before the bucket is asked.
  if (fresh.some(({ keys }) => !namesUploaderStorage(keys, organization.id, ctx.var.actor.id, { allowLocal: true }))) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'storage_key' } });
  }
  // A link stores no file: its size is 0, whatever the client sent.
  const storedSizes = await Promise.all(fresh.map(({ keys, linkCard }) => (linkCard ? 0 : storedFileSize(keys, storage.bucketName))));

  const createdAttachments = await tenantWrite(ctx, async (txCtx) => {
    const attachmentsToInsert: InsertAttachmentModel[] = [];
    for (const [index, { stx, draft, ...att }] of fresh.entries()) {
      const values = {
        ...att,
        ...storage,
        size: storedSizes[index] ?? att.size,
        linkCard: att.linkCard ?? null,
        convertedContentType: att.convertedContentType || null,
        groupId: att.groupId || null,
        tenantId: organization.tenantId,
        organizationId: organization.id,
        createdAt: now,
        createdBy: ctx.var.actor.id,
        publishedAt: draft ? null : now,
        stx: buildStx(stx),
      };
      // The ancestor columns come from the home channel's own row.
      const { columns: homeColumns } = await resolveRowHome(txCtx, 'attachment', att, values);
      attachmentsToInsert.push({ ...values, ...homeColumns } satisfies InsertAttachmentModel);
    }

    const rows = await insertWithinTenantQuota(txCtx, 'attachment', () => insertAttachments(txCtx, { attachments: attachmentsToInsert }));
    // Inside the transaction, so mutation handlers join the write.
    await dispatchMutation(txCtx, 'attachment.created', { after: rows });
    return rows;
  });

  log.info('Attachments created', { count: createdAttachments.length });

  const { rows, refusedIds, created } = await answerCreate(ctx, attachmentsTable, { replayed, fresh }, createdAttachments);
  return { results: await withActorRefs(ctx, served(rows)), refusedIds, created };
}
