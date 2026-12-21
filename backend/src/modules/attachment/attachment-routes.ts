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
    summary: 'List attachments',
    description:
      'Lists attachments in the organization with optional search, filters, sorting, and pagination. Returns items and nextPageToken for pagination.',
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
      "Registers one or more attachments after client-side upload with metadata such as name, content type, size, and storage keys. Each storage key must be under the caller's upload prefix and reference an existing stored object; the size is read from storage.",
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
    summary: 'Batch rename attachments',
    description: `Renames up to ${batchUpdateMax} attachments in one transaction. Use updateAttachment to replace a description. ${batchUpdateTerms}`,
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
    description: 'Returns one attachment by ID, including its metadata and plain-text description.',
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
    description: 'Updates one attachment by ID (name or description). Use batchUpdateAttachments to rename multiple attachments in one transaction.',
    request: { params: attachmentParamSchema, body: jsonBody(attachmentUpdateStxBodySchema, mockUpdateAttachmentBody()) },
    responses: { 200: json('Attachment updated', attachmentSchema) },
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
      'Attaches storage keys for a file uploaded after the attachment was created (for offline uploads). Only the original uploader can link keys under their upload prefix while the attachment has no stored file; repeating the same keys returns the attachment unchanged.',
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
      "Replaces an attachment's stored file with a new file uploaded under the caller's upload prefix (requires update permission). Keeps the attachment ID, name, description, and link, updates keys, size, content type, and replacement metadata, and deletes the previous file. Rejects link attachments, unstored or public-bucket files, and stale replacements where the file changed since read; repeating the same keys returns the attachment unchanged.",
    request: { params: attachmentParamSchema, body: jsonBody(attachmentReplaceFileBodySchema, mockReplaceAttachmentFileBody()) },
    responses: { 200: json('Attachment with replaced file', attachmentSchema), ...errors(409) },
  }),
  batchDeleteAttachments: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    xMcpTool: { entity: 'attachment' },
    summary: 'Delete attachments',
    description: 'Deletes one or more attachments by ID. Missing or denied IDs are returned in refusedIds.',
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
      'Generates presigned download URLs for up to 50 private attachment files by ID and variant within an organization. Missing or denied IDs are returned uniformly in `refusedIds` (no 403/404 split), and the request succeeds even if all items are rejected. Public files should use the public CDN URL directly.',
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
    summary: 'Get presigned URLs for a share',
    description: `Generates presigned download URLs for up to 50 files belonging to the shared item matching the link code (the item itself if it is an attachment, plus its child attachments). Any other ID is returned in \`refusedIds\`. ${visitorRefusals} A mismatched entity type returns the same 404.`,
    request: { params: visitorParamSchema, body: jsonBody(presignShareUrlsBodySchema) },
    responses: { 200: json('Presigned URLs', batchResponseSchema(attachmentPresignedUrlSchema)) },
  }),
});
