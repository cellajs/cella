// review:flipvanhaaren status:reviewed (2026-12-13, a9ddc58e)

import { nanoid } from 'nanoid';
import { formatHlc } from 'shared/sync/hlc';
import { uuidv7 } from 'uuidv7';
import type { z } from 'zod';
import type { attachmentCreateManyStxBodySchema, attachmentUpdateStxBodySchema } from '#/modules/attachment/attachment-schema';
import type { idsWithStxBodySchema } from '#/schemas/sync-transaction-schemas';
import { benchHome } from './seeds/attachment.bench';
import { attachmentId, benchOrgPath, benchUuid, totalAttachments } from './seeds/ids';
import type { BenchProduct } from './sync/product';

/** Rows per create and per delete request of a churn batch. */
export const churnBatchSize = 10;

/** The template's sync product: a rename of a seeded attachment, with the field timestamp a client sends. */
export const attachmentProduct: BenchProduct = {
  type: 'attachment',
  field: 'name',
  total: totalAttachments,
  rowId: attachmentId,
  listPath: (orgPath) => `${orgPath}/attachments`,
  edit(index, value, { sourceId, intentMs, counter = 0, replayed }) {
    const mutationId = uuidv7();
    const json: z.input<typeof attachmentUpdateStxBodySchema> = {
      ops: { name: value },
      stx: { mutationId, sourceId, fieldTimestamps: { name: formatHlc(intentMs, counter, sourceId) }, ...(replayed && { replayed }) },
    };
    return { path: `${benchOrgPath}/attachments/${attachmentId(index)}`, json, mutationId };
  },
};

/** A rename of the user's own seeded attachment, made now. */
export const attachmentEdit = (userIndex: number) =>
  attachmentProduct.edit(userIndex % totalAttachments, `bench-attachment-${nanoid(8)}`, { sourceId: uuidv7(), intentMs: Date.now() });

/** A create names only its home channel: the organization comes from the path. */
const [home] = benchHome.sqlChannelColumns;
const homeField = home.channelType === 'organization' ? {} : { [home.idKey]: home.id };

/** A batch of attachments to create and delete again, with empty keys that name no stored file. */
export function churnBatch(): {
  create: z.input<typeof attachmentCreateManyStxBodySchema>;
  remove: z.input<ReturnType<typeof idsWithStxBodySchema>>;
} {
  // The rows take ids under a name of their own, and the next seed removes what a run leaves.
  const first = Math.floor(Math.random() * 0xffffffff) * churnBatchSize;
  const ids = Array.from({ length: churnBatchSize }, (_, i) => benchUuid('churn', first + i));
  const stx = { mutationId: uuidv7(), sourceId: uuidv7(), fieldTimestamps: {} };
  const create = ids.map((id, i) => ({
    id,
    name: `bench-churn-${first + i}`,
    filename: `bench-churn-${first + i}.pdf`,
    contentType: 'application/pdf',
    size: 1024,
    keys: { original: '' },
    ...homeField,
    stx,
  }));
  return { create, remove: { ids, stx: { mutationId: uuidv7(), sourceId: stx.sourceId } } };
}
