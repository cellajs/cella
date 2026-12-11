// review status:unreviewed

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
import { attachmentContract, type attachmentCreateManyStxBodySchema } from '#/modules/attachment/attachment-schema';
import { namesUploaderStorage } from '#/modules/attachment/helpers/storage-key';
import { storedFileSize } from '#/modules/attachment/helpers/stored-file';
import { insertWithinTenantQuota } from '#/modules/tenants/quota-lock';
import { resolveRowHome } from '#/permissions/product-home';
import { findReplayedRows } from '#/utils/idempotency';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

type CreateAttachmentsInput = z.infer<typeof attachmentCreateManyStxBodySchema>;

const served = (rows: AttachmentModel[]) => rows.map((row) => servedRow(attachmentsTable, row));

/**
 * Creates a batch of attachments; an id neither created nor the caller's live row goes in `refusedIds`.
 * @returns `created` is true when this request inserted a row; a replayed item comes back as its stored row.
 * @throws AppError 403 `restrict_by_app` past the tenant's attachment quota.
 * @throws AppError 400 `storage_key` for a key outside the uploader's prefix.
 * @throws AppError 400 `missing_object` for a key that names no stored object.
 */
export async function createAttachmentsOp(ctx: OrgContext, rawInput: CreateAttachmentsInput) {
  const input = await attachmentContract.normalizeCreateItems(ctx, rawInput);
  const { organization } = ctx.var;

  const ids = input.map((item) => item.id);
  const replayed = await findReplayedRows(ctx, attachmentsTable, ids);
  const replayedIds = new Set(replayed.map((row) => row.id));
  const fresh = input.filter((item) => !replayedIds.has(item.id));
  if (fresh.length === 0) return { results: await withActorRefs(ctx, served(replayed)), refusedIds: [], created: false };

  const now = getIsoDate();
  // The upload template decides the bucket, never the client: a row names only storage its upload used.
  const storage = uploadStorage('attachment');
  // The backend later signs these keys: they must name the caller's uploads, checked before the bucket is asked.
  if (fresh.some(({ keys }) => !namesUploaderStorage(keys, organization.id, ctx.var.actor.id, { allowLocal: true }))) {
    throw new AppError(400, 'invalid_request', 'warn', { entityType: 'attachment', meta: { reason: 'storage_key' } });
  }
  const storedSizes = await Promise.all(fresh.map(({ keys }) => storedFileSize(keys, storage.bucketName)));

  const createdAttachments = await tenantWrite(ctx, async (txCtx) => {
    const placeCtx: OrgContext = { var: { ...ctx.var, db: txCtx.var.db } };
    const attachmentsToInsert: InsertAttachmentModel[] = [];
    for (const [index, { stx, draft, ...att }] of fresh.entries()) {
      attachmentContract.requireBlockFields(att, organization.id);

      const values = {
        ...att,
        ...storage,
        size: storedSizes[index] ?? att.size,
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
      const { columns: placement } = await resolveRowHome(placeCtx, 'attachment', att, values);
      attachmentsToInsert.push({ ...values, ...placement } satisfies InsertAttachmentModel);
    }

    const rows = await insertWithinTenantQuota(txCtx, 'attachment', () => insertAttachments(txCtx, { attachments: attachmentsToInsert }));
    // Inside the transaction, so mutation handlers join the write.
    await dispatchMutation(txCtx, 'attachment.created', { after: rows });
    return rows;
  });

  log.info('Attachments created', { count: createdAttachments.length });

  // A missing id that a concurrent attempt of this create committed is a replay; any other missing id is refused.
  const insertedIds = new Set(createdAttachments.map((row) => row.id));
  const missingIds = fresh.map((item) => item.id).filter((id) => !insertedIds.has(id));
  const committedMeanwhile = missingIds.length > 0 ? await findReplayedRows(ctx, attachmentsTable, missingIds) : [];
  const committedIds = new Set(committedMeanwhile.map((row) => row.id));

  const attachmentResponses = await withActorRefs(ctx, served([...replayed, ...createdAttachments, ...committedMeanwhile]));

  return { results: attachmentResponses, refusedIds: missingIds.filter((id) => !committedIds.has(id)), created: createdAttachments.length > 0 };
}
