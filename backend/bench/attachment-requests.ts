// review:reviewed by:flipvanhaaren (2026-12-13, a9ddc58e)

import { nanoid } from 'nanoid';
import type { z } from 'zod';
import { homeIdsOf } from '#/mocks';
import type { attachmentCreateManyBodySchema, attachmentUpdateBodySchema } from '#/modules/attachment/attachment-schema';
import type { idsBodySchema } from '#/schemas';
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
  edit(index, value, editedAt = Date.now()) {
    const json: z.input<typeof attachmentUpdateBodySchema> = { ops: { name: value }, stx: { fieldTimestamps: { name: editedAt } } };
    return { path: `${benchOrgPath}/attachments/${attachmentId(index)}`, json, value };
  },
};

/** A rename of the user's own seeded attachment, made now. */
export const attachmentEdit = (userIndex: number) => attachmentProduct.edit(userIndex % totalAttachments, `bench-attachment-${nanoid(8)}`);

/** A create specifies only its home channel: the organization comes from the path. */
const homeField = homeIdsOf('attachment', benchHome.channelIdColumns);

/** A batch of attachments to create and delete again, with empty keys that name no stored file. */
export function churnBatch(): {
  create: z.input<typeof attachmentCreateManyBodySchema>;
  remove: z.input<ReturnType<typeof idsBodySchema>>;
} {
  // The rows take ids under a name of their own, and the next seed removes what a run leaves.
  const first = Math.floor(Math.random() * 0xffffffff) * churnBatchSize;
  const ids = Array.from({ length: churnBatchSize }, (_, i) => benchUuid('churn', first + i));
  const create = ids.map((id, i) => ({
    id,
    name: `bench-churn-${first + i}`,
    filename: `bench-churn-${first + i}.pdf`,
    contentType: 'application/pdf',
    size: 1024,
    keys: { original: '' },
    ...homeField,
  }));
  return { create, remove: { ids } };
}
