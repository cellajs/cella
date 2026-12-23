// review:unreviewed

import { z } from '@hono/zod-openapi';
import { linkCardTypes } from 'shared/documents/blocknote-schema-configs';
import { parseMediaRef } from 'shared/documents/media-ref';
import { isLinkCardUrl, isPlayerOfPage, linkCardTextMax } from 'shared/documents/validate-block-media-urls';
import { attachmentKinds, linkContentType } from 'shared/file-kind';
import { schemaTags } from '#/core/openapi-helpers';
import { evolutionContract } from '#/core/schema-evolution/evolution-contract';
import { createInsertSchema, createSelectSchema, describeFields } from '#/db/utils/drizzle-schema';
import type { UnservedColumnsOf } from '#/db/utils/served-columns';
import type { WithActorRefs } from '#/modules/actors/actor-refs';
import { type AttachmentModel, attachmentsTable } from '#/modules/attachment/attachment-db';
import { mockAttachmentResponse } from '#/modules/attachment/attachment-mocks';
import { productViewCountSchema } from '#/modules/entities/entities-schema';
import { linkCodeBodySchema, sharedQuerySchema } from '#/modules/entities/share-schema';
import { homeFieldsSchema, refineHomeIds } from '#/permissions/product-home';
import {
  batchResponseSchema,
  csvQuerySchema,
  maxLength,
  orderByQuerySchema,
  productEntityTypeSchema,
  productListQuerySchema,
  stxBaseSchema,
  tenantOrgParamSchema,
  translatedError,
  validIdSchema,
  validUuidSchema,
} from '#/schemas';
import { nullableActorRefSchema } from '#/schemas/actor-ref';
import { auditShape, tombstoneShape } from '#/schemas/entity-base';

/** The one place the storage-key variants are listed. */
const attachmentKeysSchema = z.object({
  /** Absent on a link, which stores no file. */
  original: z.string().max(maxLength.url).optional(),
  preview: z.string().max(maxLength.url).optional(),
  thumbnail: z.string().max(maxLength.url).optional(),
  converted: z.string().max(maxLength.url).optional(),
  /** An audio file's amplitudes from 0 to 1 as a JSON array, about 300 a second. */
  waveform: z.string().max(maxLength.url).optional(),
});
export type AttachmentKeys = z.infer<typeof attachmentKeysSchema>;

/** An image the API copied into the public bucket (`ImageAsset`), by its URL. */
const assetUrlSchema = z
  .string()
  .max(maxLength.url)
  .refine((ref) => parseMediaRef(ref, {}).kind === 'asset', translatedError('error:invalid_link_url'));

/** What a link attachment keeps of its page, as `resolveLinkCard` answered it; the page's title is the row's `name`. */
const attachmentLinkCardSchema = z
  .object({
    url: z.string().max(maxLength.url).refine(isLinkCardUrl, translatedError('error:invalid_link_url')).describe('Target URL of the link.'),
    description: z.string().max(linkCardTextMax.description).describe('Plain-text page description; empty when none is provided.'),
    publisher: z.string().max(linkCardTextMax.publisher).describe('Site name reported by the page, or its hostname.'),
    type: z.enum(linkCardTypes).describe('Link card type derived from the page `og:type`.'),
    image: z.union([assetUrlSchema, z.null()]).describe('Asset URL for the cached copy of the preview image, or null.'),
    icon: z.union([assetUrlSchema, z.null()]).describe('Asset URL for the cached copy of the site icon, or null.'),
    width: z.number().int().min(0).describe('Width of `image` in pixels, or 0 when unknown.'),
    height: z.number().int().min(0).describe('Height of `image` in pixels, or 0 when unknown.'),
    fetchedAt: z.iso.datetime().describe('Timestamp when the API fetched the page metadata.'),
    playerUrl: z
      .union([z.string().max(maxLength.url), z.null()])
      .describe('HTTPS page of the video player the page declares on its own site, or null; a click loads it in a frame.'),
  })
  .refine((card) => card.playerUrl === null || isPlayerOfPage(card.playerUrl, card.url), {
    ...translatedError('error:invalid_link_url'),
    path: ['playerUrl'],
  });
export type AttachmentLinkCard = z.infer<typeof attachmentLinkCardSchema>;

const attachmentFieldDescriptions = {
  contentType: 'MIME type of the uploaded file (e.g. image/png).',
  convertedContentType: 'MIME type of the server-converted variant, or null if none.',
  publicBucket: 'When true, the file is stored in the public bucket and served from the CDN without a presigned URL.',
  keys: 'Storage keys by variant name; only generated variants are present, and links have none.',
  linkCard:
    'Link card metadata for a link attachment, or null for a file. Link attachments store no file (`size` is 0 and `contentType` is the link content type).',
  fileReplacedAt:
    'Timestamp when the file was last replaced, or null for the original upload. Clients caching the file should refetch when this changes.',
  publishedAt: 'Timestamp when the file became readable beyond its uploader, or null while held only by a draft.',
  shared: 'Whether the attachment is publicly accessible via its short link.',
  shareEndsAt: 'Timestamp when the share expires, or null for no expiration.',
} as const;

const jsonRefinement = { keys: attachmentKeysSchema, linkCard: z.union([attachmentLinkCardSchema, z.null()]) };
const attachmentInsertSchema = describeFields(createInsertSchema(attachmentsTable, jsonRefinement), attachmentFieldDescriptions);
const attachmentSelectSchema = describeFields(createSelectSchema(attachmentsTable, jsonRefinement), attachmentFieldDescriptions);

export const attachmentSchema = z
  .object({
    ...attachmentSelectSchema.shape,
    ...auditShape,
    ...tombstoneShape,
    fileReplacedBy: nullableActorRefSchema.describe('Actor who last replaced the file, or null for the original upload.'),
    stx: stxBaseSchema,
    viewCount: productViewCountSchema,
  })
  .openapi('Attachment', {
    description:
      'A file or link attachment in an organization that syncs to clients for offline use. Stores metadata and storage keys rather than file bytes; clients fetch private files through presigned URLs.',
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
    linkCard: attachmentLinkCardSchema.optional().openapi({
      description: 'Creates a link attachment with no `keys` and the link content type.',
    }),
    draft: z.boolean().optional().openapi({
      description: 'Creates an unpublished attachment for a draft document; it remains private to the uploader until the document is published.',
    }),
    // The home id of a row that lives in a channel; none while attachments live in the organization.
    ...homeFieldsSchema('attachment'),
  });

export const attachmentContract = evolutionContract.product('attachment', {
  createItem: attachmentCreateBodySchema,
  fieldOps: {
    name: z.string().max(maxLength.field).describe('Display name of the attachment.'),
    /** BlockNote blocks JSON; the collaborative editor persists it through the Yjs materializer. */
    description: z.string().max(maxLength.html).describe('Attachment description as BlockNote blocks JSON.'),
  },
  blockFields: ['description'],
});

/** A link item names the link content type and no storage; a file item names its original. */
const refineLinkItems = (items: { linkCard?: AttachmentLinkCard; contentType: string; keys: AttachmentKeys }[], ctx: z.RefinementCtx) => {
  for (const [index, { linkCard, contentType, keys }] of items.entries()) {
    const linkShaped = contentType === linkContentType && Object.values(keys).every((key) => key === undefined);
    const valid = linkCard ? linkShaped : contentType !== linkContentType && keys.original !== undefined;
    if (!valid) {
      ctx.addIssue({ code: 'custom', path: [index, linkCard ? 'linkCard' : 'keys'], message: 'A link holds no file, and a file holds its original' });
    }
  }
};

export const attachmentCreateManyStxBodySchema = attachmentContract.createItemSchema
  .array()
  .min(1)
  .max(50)
  .superRefine(refineHomeIds('attachment'))
  .superRefine(refineLinkItems);

export const attachmentUpdateStxBodySchema = attachmentContract.updateBodySchema;

export const attachmentBatchUpdateBodySchema = attachmentContract.batchUpdateBodySchema;

/** The storage keys a deferred upload produced, for a row created while its file was still local. */
export const attachmentLinkKeysBodySchema = z.object({
  keys: attachmentKeysSchema.required({ original: true }),
  convertedContentType: z.string().max(maxLength.field).nullable().optional(),
});

/** Another file for an attachment that has one stored: what the row holds of its file, with the original it gives up. */
export const attachmentReplaceFileBodySchema = z.object({
  keys: attachmentKeysSchema.required({ original: true }),
  replacesKey: z.string().max(maxLength.url).openapi({
    description: 'Expected current `keys.original` value; the replacement is rejected if another write has already replaced the file.',
  }),
  filename: z.string().max(maxLength.field),
  contentType: z
    .string()
    .max(maxLength.field)
    .refine((contentType) => contentType !== linkContentType, 'A link holds no file'),
  size: z
    .number()
    .int()
    .min(0)
    .openapi({ description: 'File size of the original in bytes; overwritten with the stored object size when verified against the bucket.' }),
  convertedContentType: z.string().max(maxLength.field).nullable(),
});

export const attachmentBatchResponseSchema = batchResponseSchema(attachmentSchema);

const attachmentSortKeys = attachmentSelectSchema.keyof().extract(['name', 'createdAt', 'contentType']);

/** The path of one attachment in its organization. */
export const attachmentParamSchema = tenantOrgParamSchema.extend({ attachmentId: validIdSchema.describe('Attachment ID.') });

export const attachmentListQuerySchema = productListQuerySchema({
  orderBy: orderByQuerySchema(attachmentSortKeys.options, 'createdAt desc'),
  /** Narrows the list to the rows homed at or below one channel; omitted or the organization itself reads org-wide. */
  channelId: validUuidSchema.optional().describe('Filter to attachments homed at or below this channel ID; omit for the whole organization.'),
  shared: sharedQuerySchema,
  kinds: csvQuerySchema(z.enum(attachmentKinds), attachmentKinds.length).describe(
    'Comma-separated kinds to include: `link` or file kinds such as `image`, `video`, `audio`, `pdf`, or `text`. Multiple values are unioned; omit to include all kinds.',
  ),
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

/** The files of a shared row a visitor asks to sign, with the link code they present and the type of the row it names. */
export const presignShareUrlsBodySchema = linkCodeBodySchema.extend({
  entityType: productEntityTypeSchema.openapi({ description: 'Entity type of the shared item, from the short-link page path.' }),
  ...attachmentPresignedUrlsBodySchema.shape,
});

/** A visitor's view of a shared attachment: the file or the link, and nothing of where it lives or who keeps it. */
export const attachmentVisitorViewSchema = z.object({
  id: validUuidSchema,
  name: z.string(),
  filename: z.string(),
  contentType: z.string(),
  convertedContentType: z.union([z.string(), z.null()]),
  size: z.number().int(),
  linkCard: z.union([attachmentLinkCardSchema, z.null()]).describe('Link card metadata for a link attachment, or null for a file.'),
  variants: z
    .array(attachmentVariantSchema)
    .openapi({ description: 'Stored file variants a visitor can presign, with `original` first; empty for a link.' }),
});
