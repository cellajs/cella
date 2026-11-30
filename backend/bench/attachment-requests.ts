import { nanoid } from 'nanoid';
import { hierarchy } from 'shared';
import { formatHlc } from 'shared/utils/hlc';
import { uuidv7 } from 'uuidv7';
import type { z } from 'zod';
import type { attachmentCreateManyStxBodySchema, attachmentUpdateStxBodySchema } from '#/modules/attachment/attachment-schema';
import type { idsWithStxBodySchema } from '#/schemas/sync-transaction-schemas';
import { ORG_PATH } from './bench-user';
import { TOTAL_ATTACHMENTS } from './seeds/attachment-constants';
import { benchAttachmentHome } from './seeds/attachment-home.app';
import { attachmentId } from './seeds/ids';
import type { BenchProduct } from './sync/product';

/** Rows per create and per delete request of a churn batch. */
export const CHURN_BATCH_SIZE = 10;
/** Past the seeded attachments and still inside the bench id band, so the next seed removes what a run leaves. */
const FIRST_CHURN_INDEX = 0x1000000;

/** The template's sync product: a rename of a seeded attachment, with the field timestamp a client sends. */
export const attachmentProduct: BenchProduct = {
  type: 'attachment',
  field: 'name',
  total: TOTAL_ATTACHMENTS,
  rowId: attachmentId,
  listPath: (orgPath) => `${orgPath}/attachments`,
  edit(index, value, { sourceId, intentMs, counter = 0, replayed }) {
    const mutationId = uuidv7();
    const json: z.input<typeof attachmentUpdateStxBodySchema> = {
      ops: { name: value },
      stx: { mutationId, sourceId, fieldTimestamps: { name: formatHlc(intentMs, counter, sourceId) }, ...(replayed && { replayed }) },
    };
    return { path: `${ORG_PATH}/attachments/${attachmentId(index)}`, json, mutationId };
  },
};

/** A rename of the user's own seeded attachment, made now. */
export function attachmentEdit(userIndex: number): { path: string; json: object } {
  const { path, json } = attachmentProduct.edit(userIndex % TOTAL_ATTACHMENTS, `bench-attachment-${nanoid(8)}`, {
    sourceId: uuidv7(),
    intentMs: Date.now(),
  });
  return { path, json };
}

/** The placement field of a create body: the deepest home id alone, since the server reads the chain above it off that channel. None for an attachment in the organization. */
function createHomeField(index: number): Record<string, string> {
  const [home] = hierarchy.resolveNonNullAncestors('attachment', benchAttachmentHome(index));
  return home ? { [home.idColumn]: home.id } : {};
}

/** One batch of new attachments and the body that deletes them again. The files never exist: an empty key names no stored object. */
export function churnBatch(): {
  create: z.input<typeof attachmentCreateManyStxBodySchema>;
  remove: z.input<ReturnType<typeof idsWithStxBodySchema>>;
} {
  const first = FIRST_CHURN_INDEX + Math.floor(Math.random() * 0xffffffff) * CHURN_BATCH_SIZE;
  const ids = Array.from({ length: CHURN_BATCH_SIZE }, (_, i) => attachmentId(first + i));
  const stx = { mutationId: uuidv7(), sourceId: uuidv7(), fieldTimestamps: {} };
  const create = ids.map((id, i) => ({
    id,
    name: `bench-churn-${first + i}`,
    filename: `bench-churn-${first + i}.pdf`,
    contentType: 'application/pdf',
    size: 1024,
    keys: { original: '' },
    ...createHomeField(first + i),
    stx,
  }));
  return { create, remove: { ids, stx: { mutationId: uuidv7(), sourceId: stx.sourceId } } };
}
