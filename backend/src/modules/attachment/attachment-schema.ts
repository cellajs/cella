// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';
import { createInsertSchema, createSelectSchema, describeFields } from '#/db/utils/drizzle-schema';
import type { UnservedColumnsOf } from '#/db/utils/served-columns';
import type { WithActorRefs } from '#/modules/actors/actor-refs';
import { type AttachmentModel, attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockAttachmentResponse } from '#/modules/attachment/attachment-mocks';
import { productViewCountSchema } from '#/modules/entities/entities-schema';
import { shareCodeBodySchema, sharedQuerySchema } from '#/modules/entities/share-schema';
import { homeFieldsSchema, refineHomeIds } from '#/permissions/product-home';
import {
  batchResponseSchema,
  maxLength,
  orderByQuerySchema,
  productEntityTypeSchema,
  productListQuerySchema,
  stxBaseSchema,
  tenantOrgParamSchema,
  validIdSchema,
  validUuidSchema,
} from '#/schemas';
import { auditShape, tombstoneShape } from '#/schemas/entity-base';

/** The one place the storage-key variants are listed. */
const attachmentKeysSchema = z.object({
  original: z.string().max(maxLength.url),
  preview: z.string().max(maxLength.url).optional(),
  thumbnail: z.string().max(maxLength.url).optional(),
  converted: z.string().max(maxLength.url).optional(),
});
export type AttachmentKeys = z.infer<typeof attachmentKeysSchema>;

const attachmentFieldDescriptions = {
  contentType: 'MIME type of the uploaded file (e.g. image/png).',
  convertedContentType: 'MIME type of the server-converted variant; null when none.',
  publicBucket: 'When true, the file is stored in the public bucket and served from the CDN without a presigned URL.',
  keys: 'Storage keys by variant name; only generated variants are present.',
  publishedAt: 'When the file became readable beyond its uploader; null while only a draft row holds it.',
  shared: 'Whether a share link opens the file to whoever holds the link, which no read of the file carries.',
  shareEndsAt: 'When the share link stops opening the file; null for a share without an end.',
} as const;

const keysRefinement = { keys: attachmentKeysSchema };
const attachmentInsertSchema = describeFields(createInsertSchema(attachmentsTable, keysRefinement), attachmentFieldDescriptions);
const attachmentSelectSchema = describeFields(createSelectSchema(attachmentsTable, keysRefinement), attachmentFieldDescriptions);

export const attachmentSchema = z
  .object({
    ...attachmentSelectSchema.shape,
    ...auditShape,
    ...tombstoneShape,
    stx: stxBaseSchema,
    viewCount: productViewCountSchema,
  })
  .openapi('Attachment', {
    description:
      'A file in an organization: a product entity that syncs to clients and works offline. It holds the file metadata and storage keys, not the file itself; a client fetches the file through a signed URL.',
    example: mockAttachmentResponse(),
    'x-tags': schemaTags('data', 'attachments', 'cella'),
  });

/** An attachment as a write or a single read answers it: its served columns, its writers as references. */
export type AttachmentResponse = WithActorRefs<Omit<AttachmentModel, UnservedColumnsOf<typeof attachmentsTable>>>;

const attachmentCreateBodySchema = attachmentInsertSchema
  .pick({
    id: true,
    name: true,
    filename: true,
    contentType: true,
    size: true,
    // `bucketName` and `publicBucket` are left out: the server stamps them from the attachment upload template.
    keys: true,
    groupId: true,
    convertedContentType: true,
  })
  .extend({
    id: validUuidSchema,
    size: z.number().int().min(0),
    draft: z.boolean().optional().openapi({
      description:
        "Create unpublished, for an upload into a document that is not published: the file stays its uploader's until the document publishes it.",
    }),
    // The home id of a row that lives in a channel; none while attachments live in the organization.
    ...homeFieldsSchema('attachment'),
  });

export const attachmentContract = evolutionContract.product('attachment', {
  createItem: attachmentCreateBodySchema,
  fieldOps: {
    name: z.string().max(maxLength.field),
    /** BlockNote blocks JSON; the collaborative editor persists it through the Yjs materializer. */
    description: z.string().max(maxLength.html),
  },
  blockFields: ['description'],
});

export const attachmentCreateManyStxBodySchema = attachmentContract.createItemSchema.array().min(1).max(50).superRefine(refineHomeIds('attachment'));

export const attachmentUpdateStxBodySchema = attachmentContract.updateBodySchema;

export const attachmentBatchUpdateBodySchema = attachmentContract.batchUpdateBodySchema;

/** The storage keys a deferred upload produced, for a row created while its file was still local. */
export const attachmentLinkKeysBodySchema = z.object({
  keys: attachmentKeysSchema,
  convertedContentType: z.string().max(maxLength.field).nullable().optional(),
});

export const attachmentBatchResponseSchema = batchResponseSchema(attachmentSchema);

const attachmentSortKeys = attachmentSelectSchema.keyof().extract(['name', 'createdAt', 'contentType']);

/** The path of one attachment in its organization. */
export const attachmentParamSchema = tenantOrgParamSchema.extend({ attachmentId: validIdSchema });

export const attachmentListQuerySchema = productListQuerySchema({
  orderBy: orderByQuerySchema(attachmentSortKeys.options, 'createdAt desc'),
  /** Narrows the list to the rows homed at or below one channel; omitted or the organization itself reads org-wide. */
  channelId: validUuidSchema.optional(),
  shared: sharedQuerySchema,
});

/** Selectable stored-file variants: the cloud variants of the frontend `BlobVariant`. */
export const attachmentVariantSchema = attachmentKeysSchema.keyof();

/**
 * The most attachments one `presignAttachmentUrls` request names.
 * @public
 */
export const presignedUrlsCap = 50;

/** Names a private file by `attachmentId` and `variant`: a client never submits a storage key. */
export const attachmentPresignedUrlsBodySchema = z.object({
  items: z
    .array(z.object({ attachmentId: validUuidSchema, variant: attachmentVariantSchema.default('original') }))
    .min(1)
    .max(presignedUrlsCap),
});

export const attachmentPresignedUrlSchema = z.object({ attachmentId: validUuidSchema, variant: attachmentVariantSchema, url: z.string() });

/** The files of a shared row a visitor asks to sign, with the share code they present and the type of the row it opens. */
export const presignShareUrlsBodySchema = shareCodeBodySchema.extend({
  entityType: productEntityTypeSchema.openapi({ description: 'The type of the row the share code opens, from the path of the page it opens.' }),
  ...attachmentPresignedUrlsBodySchema.shape,
});

/** A visitor's view of a shared attachment: the file, and nothing of where it lives or who keeps it. */
export const attachmentVisitorViewSchema = z.object({
  id: validUuidSchema,
  name: z.string(),
  filename: z.string(),
  contentType: z.string(),
  convertedContentType: z.union([z.string(), z.null()]),
  size: z.number().int(),
  variants: z.array(attachmentVariantSchema).openapi({ description: 'The stored files of the attachment a visitor may sign, `original` first.' }),
});
