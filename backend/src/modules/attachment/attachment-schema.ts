// review:unreviewed

import { z } from '@hono/zod-openapi';
import { linkCardTypes } from 'shared/documents/blocknote-schema-configs';
import { parseMediaRef } from 'shared/documents/media-ref';
import { isLinkCardUrl, linkCardTextMax } from 'shared/documents/validate-block-media-urls';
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
const attachmentLinkCardSchema = z.object({
  url: z.string().max(maxLength.url).refine(isLinkCardUrl, translatedError('error:invalid_link_url')).describe('The page the link opens'),
  description: z.string().max(linkCardTextMax.description).describe('Plain text; empty when the page names none'),
  publisher: z.string().max(linkCardTextMax.publisher).describe("The page's own name for its site, or else its hostname"),
  type: z.enum(linkCardTypes).describe("From the page's `og:type`"),
  image: z.union([assetUrlSchema, z.null()]).describe("Asset URL of the copy of the page's preview image"),
  icon: z.union([assetUrlSchema, z.null()]).describe("Asset URL of the copy of the page's icon"),
  width: z.number().int().min(0).describe('Pixel width of `image`, 0 when unknown'),
  height: z.number().int().min(0).describe('Pixel height of `image`, 0 when unknown'),
  fetchedAt: z.iso.datetime().describe('When the API read the page'),
});
export type AttachmentLinkCard = z.infer<typeof attachmentLinkCardSchema>;

const attachmentFieldDescriptions = {
  contentType: 'MIME type of the uploaded file (e.g. image/png).',
  convertedContentType: 'MIME type of the server-converted variant; null when none.',
  publicBucket: 'When true, the file is stored in the public bucket and served from the CDN without a presigned URL.',
  keys: 'Storage keys by variant name; only generated variants are present, and a link holds none.',
  linkCard:
    'The card of the page a link attachment opens; null for a file. A link stores no file: its `contentType` is the link content type and its `size` is 0.',
  fileReplacedAt:
    'When the file was last replaced; null for the file as uploaded. A client that keeps a copy of the file fetches it again when this changes.',
  publishedAt: 'When the file became readable beyond its uploader; null while only a draft row holds it.',
  shared: "Whether the file's short link opens it to whoever holds the link.",
  shareEndsAt: 'When the share ends; null for a share without an end.',
} as const;

const jsonRefinement = { keys: attachmentKeysSchema, linkCard: z.union([attachmentLinkCardSchema, z.null()]) };
const attachmentInsertSchema = describeFields(createInsertSchema(attachmentsTable, jsonRefinement), attachmentFieldDescriptions);
const attachmentSelectSchema = describeFields(createSelectSchema(attachmentsTable, jsonRefinement), attachmentFieldDescriptions);

export const attachmentSchema = z
  .object({
    ...attachmentSelectSchema.shape,
    ...auditShape,
    ...tombstoneShape,
    fileReplacedBy: nullableActorRefSchema.describe('Who last replaced the file; null for the file as uploaded.'),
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
    linkCard: attachmentLinkCardSchema.optional().openapi({
      description: 'Creates a link: the item then holds no `keys`, and its `contentType` is the link content type.',
    }),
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
    description: "The attachment's `keys.original` as the client last read it: a replace of a file someone else replaced since is refused.",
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
    .openapi({ description: "Bytes of the original; the stored object's size replaces it where the API reads the bucket." }),
  convertedContentType: z.string().max(maxLength.field).nullable(),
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
  kinds: csvQuerySchema(z.enum(attachmentKinds), attachmentKinds.length).describe(
    'Kinds to list, comma-separated: `link`, or a kind of file such as `image`, `video`, `audio`, `pdf` or `text`. Several kinds widen each other, and absent lists every kind.',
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
  entityType: productEntityTypeSchema.openapi({ description: 'The type of the shared row, from the path of the page its short link opens.' }),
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
  linkCard: z.union([attachmentLinkCardSchema, z.null()]).describe('The card of the page a link attachment opens; null for a file.'),
  variants: z
    .array(attachmentVariantSchema)
    .openapi({ description: 'The stored files of the attachment a visitor may sign, `original` first; none for a link.' }),
});
