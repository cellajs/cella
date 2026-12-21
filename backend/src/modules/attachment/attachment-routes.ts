// review:unreviewed

import { batchUpdateMax } from 'shared/sync/sync-pace';
import { batchUpdateTerms } from '#/core/schema-evolution/update-schema';
import { createXRoutes, errors, json, jsonBody, replayedCreateLabel, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, publicGuard, tenantGuard } from '#/middlewares/guard';
import { rangeResponseCache } from '#/middlewares/range-response-cache';
import { bulkPointsLimiter, presignedUrlLimiter, sharedReadLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  mockAttachmentsPageResponse,
  mockBatchAttachmentsResponse,
  mockBatchUpdateAttachmentsBody,
  mockCreateAttachmentsBody,
  mockLinkAttachmentKeysBody,
  mockPresignedUrlsBody,
  mockPresignedUrlsResponse,
  mockReplaceAttachmentFileBody,
  mockUpdateAttachmentBody,
} from '#/modules/attachment/attachment-mocks';
import {
  attachmentBatchResponseSchema,
  attachmentBatchUpdateBodySchema,
  attachmentCreateManyStxBodySchema,
  attachmentLinkKeysBodySchema,
  attachmentListQuerySchema,
  attachmentParamSchema,
  attachmentPresignedUrlSchema,
  attachmentPresignedUrlsBodySchema,
  attachmentReplaceFileBodySchema,
  attachmentSchema,
  attachmentUpdateStxBodySchema,
  presignShareUrlsBodySchema,
} from '#/modules/attachment/attachment-schema';
import { visitorParamSchema, visitorRefusals } from '#/modules/entities/share-routes';
import { batchResponseSchema, idsWithStxBodySchema, productListResponseSchema, tenantOrgParamSchema } from '#/schemas';

/** OpenAPI tags of the attachment operations. */
export const attachmentTags = ['attachments', 'cella', 'product'];

export const attachmentRoutes = createXRoutes(attachmentTags, {
  listAttachments: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { product: 'attachment' },
    xCache: [rangeResponseCache('attachment')],
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Get attachments',
    description: 'Lists the attachments of the organization, with optional search, sorting and paging. Returns metadata and the description as text.',
    request: { params: tenantOrgParamSchema, query: attachmentListQuerySchema },
    responses: { 200: json('Attachments', productListResponseSchema('attachment', attachmentSchema), mockAttachmentsPageResponse()) },
  }),
  batchCreateAttachments: xRoute({
    method: 'post',
    path: '/~batch-create',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'attachment:write',
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Create attachments',
    description:
      "Registers one or more new attachments after client side upload. Includes metadata like name, content type, size and storage keys. Every storage key must lie under the caller's own upload prefix and name a stored object; the size comes from storage.",
    request: { params: tenantOrgParamSchema, body: jsonBody(attachmentCreateManyStxBodySchema, mockCreateAttachmentsBody()) },
    responses: {
      200: json(replayedCreateLabel, attachmentBatchResponseSchema, mockBatchAttachmentsResponse()),
      201: json('Attachments created', attachmentBatchResponseSchema, mockBatchAttachmentsResponse()),
    },
  }),
  batchUpdateAttachments: xRoute({
    method: 'post',
    path: '/~batch-update',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    xMcpTool: { entity: 'attachment' },
    summary: 'Update attachments',
    description: `Renames up to ${batchUpdateMax} attachments or replaces their descriptions, each with its own ops, in one transaction. ${batchUpdateTerms}`,
    request: { params: tenantOrgParamSchema, body: jsonBody(attachmentBatchUpdateBodySchema, mockBatchUpdateAttachmentsBody()) },
    responses: { 200: json('Attachments', attachmentBatchResponseSchema, mockBatchAttachmentsResponse()) },
  }),
  getAttachment: xRoute({
    method: 'get',
    path: '/{attachmentId}',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Get attachment',
    description: 'Returns one attachment: its metadata and the description as text.',
    request: { params: attachmentParamSchema },
    responses: { 200: json('Attachment', attachmentSchema) },
  }),
  updateAttachment: xRoute({
    method: 'patch',
    path: '/{attachmentId}',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    xMcpTool: { entity: 'attachment' },
    summary: 'Update attachment',
    description: 'Renames an attachment or replaces its description.',
    request: { params: attachmentParamSchema, body: jsonBody(attachmentUpdateStxBodySchema, mockUpdateAttachmentBody()) },
    responses: { 200: json('Attachment was updated', attachmentSchema) },
  }),
  linkAttachmentKeys: xRoute({
    method: 'post',
    path: '/{attachmentId}/~link-keys',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'attachment:write',
    xRateLimiter: [singlePointsLimiter],
    summary: 'Link attachment keys',
    description:
      'Stores the storage keys of a file its uploader uploaded after creating the attachment, for a file added offline. Only the uploader may link them, under their own upload prefix, and only while the attachment has no stored file. Repeating the same keys returns the attachment unchanged.',
    request: { params: attachmentParamSchema, body: jsonBody(attachmentLinkKeysBodySchema, mockLinkAttachmentKeysBody()) },
    responses: { 200: json('Attachment with stored file', attachmentSchema), ...errors(409) },
  }),
  replaceAttachmentFile: xRoute({
    method: 'post',
    path: '/{attachmentId}/~replace-file',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'attachment:write',
    xRateLimiter: [singlePointsLimiter],
    summary: 'Replace attachment file',
    description:
      "Stores another file under an attachment whoever may update it uploaded under their own upload prefix, as a crop of a picture does. The attachment keeps its id, name, description and link, takes the new file's keys, size and content type, and names who replaced the file and when. The file it gives up is deleted. An attachment that is a link, whose file is not stored yet or whose file is in the public bucket is refused, and so is a replace of a file that changed since the client read it. Repeating the same keys returns the attachment unchanged.",
    request: { params: attachmentParamSchema, body: jsonBody(attachmentReplaceFileBodySchema, mockReplaceAttachmentFileBody()) },
    responses: { 200: json('Attachment with its new file', attachmentSchema), ...errors(409) },
  }),
  batchDeleteAttachments: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    xMcpTool: { entity: 'attachment' },
    summary: 'Delete attachments',
    description:
      'Deletes one or more attachments by ID. Their stored files are kept for the deleted-items period, then deleted when the nightly retention job removes the rows.',
    request: { params: tenantOrgParamSchema, body: jsonBody(idsWithStxBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
  presignAttachmentUrls: xRoute({
    method: 'post',
    path: '/~presign-urls',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    // Signing download URLs needs read access only.
    xScope: 'attachment:read',
    xRateLimiter: [presignedUrlLimiter],
    summary: 'Get presigned URLs',
    description:
      'Signs download URLs for up to 50 private attachment files in one call, referenced by id + variant. Missing and denied ids come back in a uniform refusedIds list (no 403/404 split), and the call succeeds even when every item is refused. Public files should use the public CDN URL directly. Requires organization context.',
    request: { params: tenantOrgParamSchema, body: jsonBody(attachmentPresignedUrlsBodySchema, mockPresignedUrlsBody()) },
    responses: { 200: json('Presigned URLs', batchResponseSchema(attachmentPresignedUrlSchema), mockPresignedUrlsResponse()) },
  }),
});

/** The visitor's routes, mounted under `/share`: they read through the link code of a shared row, in the body. */
export const attachmentShareRoutes = createXRoutes(attachmentTags, {
  presignAttachmentShareUrls: xRoute({
    method: 'post',
    path: '/~presign-share-urls',
    xEnabledBy: { product: 'attachment' },
    xGuard: [publicGuard],
    xRateLimiter: [sharedReadLimiter, presignedUrlLimiter],
    summary: 'Get presigned URLs of a share',
    description: `Signs download URLs for up to 50 files of the shared row that holds the link code, of every type with a visitor view: the row itself when it is an attachment, and the attachments that are part of it. Every other id comes back in refusedIds. ${visitorRefusals} So does a type other than the row's.`,
    request: { params: visitorParamSchema, body: jsonBody(presignShareUrlsBodySchema) },
    responses: { 200: json('Presigned URLs', batchResponseSchema(attachmentPresignedUrlSchema)) },
  }),
});
