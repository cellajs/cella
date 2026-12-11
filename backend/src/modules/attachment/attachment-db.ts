// review status:unreviewed

import { bigint, boolean, index, jsonb, snakeCase, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenantPolicy } from '#/db/rls-helpers';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { homeNumberIndex, numberColumn } from '#/db/utils/number-column';
import { organizationForeignKey } from '#/db/utils/organization-foreign-key';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { shareColumns, shareConstraints } from '#/db/utils/share-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { AttachmentKeys } from '#/modules/attachment/attachment-schema';

/** Each attachment belongs to exactly one tenant and organization: the RLS isolation boundary. */
export const attachmentsTable = snakeCase.table(
  'attachments',
  {
    ...productColumns('attachment'),
    ...numberColumn,
    ...shareColumns(),
    /** Bytes in the public bucket, served from the CDN; the permission engine still decides who reads the row. */
    publicBucket: boolean().notNull().default(false),
    bucketName: varchar({ length: maxLength.field }).notNull(),
    /** Upload batch grouping (multi-file uploads shown as one carousel), not ownership. */
    groupId: uuid(),
    filename: varchar({ length: maxLength.field }).notNull(),
    contentType: varchar({ length: maxLength.field }).notNull(),
    convertedContentType: varchar({ length: maxLength.field }),
    size: bigint({ mode: 'number' }).notNull(),
    /** Storage keys per variant; a variant other than `original` appears once the upload pipeline generates it. */
    keys: jsonb().$type<AttachmentKeys>().notNull(),
    /** Null while only an unpublished document holds the file (`draft` at create): its uploader alone reads it. */
    publishedAt: isoTimestamp().defaultNow(),
    ...channelRelationColumns('attachment'),
  },
  (table) => [
    ...productIndexes('attachments', table),
    // The list's default order, read backward: `.desc()` would emit NULLS LAST, which `ORDER BY ... DESC` cannot use.
    index('attachments_organization_id_created_at_index').on(table.organizationId, table.createdAt, table.id),
    index('attachments_group_id_index').on(table.groupId),
    // An index and a tenant-checked key per sub-organization ancestor column; none for org-homed rows.
    ...channelRelationConstraints('attachments', table, 'attachment'),
    homeNumberIndex('attachments', table, 'attachment'),
    ...shareConstraints('attachments', table),
    organizationForeignKey(table),
    tenantPolicy('attachments', table),
  ],
);

export type AttachmentModel = typeof attachmentsTable.$inferSelect;
export type InsertAttachmentModel = typeof attachmentsTable.$inferInsert;
