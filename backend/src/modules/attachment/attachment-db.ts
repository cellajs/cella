// review:unreviewed

import { bigint, boolean, index, jsonb, uuid, varchar } from 'drizzle-orm/pg-core';
import { tenantPolicy } from '#/db/rls-helpers';
import { writerColumn } from '#/db/utils/audit-columns';
import { channelRelationColumns, channelRelationConstraints } from '#/db/utils/channel-relation-columns';
import { maxLength } from '#/db/utils/constraints';
import { defineTable } from '#/db/utils/define-table';
import { homeNumberIndex, numberColumn } from '#/db/utils/number-column';
import { productColumns, productIndexes } from '#/db/utils/product-columns';
import { publishedColumn } from '#/db/utils/published-column';
import { shareColumns } from '#/db/utils/share-columns';
import { isoTimestamp } from '#/db/utils/timestamp-columns';
import type { AttachmentKeys } from '#/modules/attachment/attachment-schema';
import type { LinkCard } from '#/modules/link-cards/link-cards-schema';

/** Each attachment belongs to exactly one tenant and organization: the RLS isolation boundary. */
export const attachmentsTable = defineTable(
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
    /** Storage keys per variant; a variant other than `original` appears once the upload pipeline generates it. Empty for a link. */
    keys: jsonb().$type<AttachmentKeys>().notNull(),
    /** The card of the page a link attachment opens, as the API read it when the link was added; null for a file. */
    linkCard: jsonb().$type<LinkCard>(),
    /** When a replace last stored another file under this row; null for the file its upload stored. A copy on a device remembers it. */
    fileReplacedAt: isoTimestamp(),
    fileReplacedBy: writerColumn(),
    /** Null while only an unpublished document holds the file (`draft` at create): its uploader alone reads it. */
    ...publishedColumn,
    ...channelRelationColumns('attachment'),
  },
  (table) => [
    ...productIndexes('attachments', table),
    // The list's default order, read backward: `.desc()` would emit NULLS LAST, which `ORDER BY ... DESC` cannot use.
    index('attachments_organization_id_created_at_index').on(table.organizationId, table.createdAt, table.id),
    ...channelRelationConstraints('attachments', table, 'attachment'),
    homeNumberIndex('attachments', table, 'attachment'),
    tenantPolicy('attachments', table),
  ],
);

export type AttachmentModel = typeof attachmentsTable.$inferSelect;
export type InsertAttachmentModel = typeof attachmentsTable.$inferInsert;
