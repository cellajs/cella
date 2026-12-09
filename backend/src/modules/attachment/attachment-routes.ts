import { batchUpdateMax } from 'shared/sync/sync-pace';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, tenantGuard } from '#/middlewares/guard';
import { sharedRangeAnswers } from '#/middlewares/range-answers';
import { bulkPointsLimiter, presignedUrlLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  mockBatchAttachmentsResponse,
  mockBatchUpdateAttachmentsBody,
  mockCreateAttachmentsBody,
  mockDeleteAttachmentsBody,
  mockLinkAttachmentKeysBody,
  mockPaginatedAttachmentsResponse,
  mockPresignedUrlsBody,
  mockPresignedUrlsResponse,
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
  attachmentSchema,
  attachmentUpdateStxBodySchema,
} from '#/modules/attachment/attachment-schema';
import { batchResponseSchema, idsWithStxBodySchema, productListResponseSchema, tenantOrgParamSchema } from '#/schemas';

/** OpenAPI tags of the attachment operations. */
export const attachmentTags = ['attachments', 'cella', 'product'];

export const attachmentRoutes = createXRoutes(attachmentTags, {
  listAttachments: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { product: 'attachment' },
    xCache: [sharedRangeAnswers('attachment')],
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xMcpTool: {
      description: 'List attachments of the organization with optional search, sorting and paging. Returns metadata and the description as text.',
      approvalRequired: false,
      entity: 'attachment',
    },
    summary: 'Get attachments',
    description: 'Returns a paginated list of attachments for the organization.',
    request: { params: tenantOrgParamSchema, query: attachmentListQuerySchema },
    responses: { 200: json('Attachments', productListResponseSchema('attachment', attachmentSchema), mockPaginatedAttachmentsResponse()) },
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
      200: json(
        'Nothing created\n\nThis request inserted no row. The body returns the rows an earlier attempt created (an idempotent replay) and lists the ids it rejected.',
        attachmentBatchResponseSchema,
        mockBatchAttachmentsResponse(),
      ),
      201: json('Attachments created', attachmentBatchResponseSchema, mockBatchAttachmentsResponse()),
    },
  }),
  batchUpdateAttachments: xRoute({
    method: 'post',
    path: '/~batch-update',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    xMcpTool: {
      description: 'Rename several attachments in one call, each with its own ops.',
      approvalRequired: true,
      entity: 'attachment',
    },
    summary: 'Update attachments',
    description: `Updates up to ${batchUpdateMax} attachments in one transaction. A row the caller may not update is listed in \`refusedIds\`, and a row whose ops change nothing is answered as stored. Takes no \`If-Match\`: send a conditional update to the single route.`,
    request: { params: tenantOrgParamSchema, body: jsonBody(attachmentBatchUpdateBodySchema, mockBatchUpdateAttachmentsBody()) },
    responses: { 200: json('Attachments', attachmentBatchResponseSchema, mockBatchAttachmentsResponse()) },
  }),
  getAttachment: xRoute({
    method: 'get',
    path: '/{attachmentId}',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xMcpTool: {
      description: 'Read one attachment: its metadata and the description as text.',
      approvalRequired: false,
      entity: 'attachment',
    },
    summary: 'Get attachment',
    description: 'Returns a single attachment by ID.',
    request: { params: attachmentParamSchema },
    responses: { 200: json('Attachment', attachmentSchema) },
  }),
  updateAttachment: xRoute({
    method: 'patch',
    path: '/{attachmentId}',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    xMcpTool: {
      description: 'Rename an attachment or replace its description.',
      approvalRequired: true,
      entity: 'attachment',
    },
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
    // The operation checks read access and that the actor uploaded the file; the access scope is `attachment:write`.
    xScope: 'attachment:write',
    xRateLimiter: [singlePointsLimiter],
    summary: 'Link attachment keys',
    description:
      'Stores the storage keys of a file its uploader uploaded after creating the attachment, for a file added offline. Only the uploader may link them, under their own upload prefix, and only while the attachment has no stored file. Repeating the same keys returns the attachment unchanged.',
    request: { params: attachmentParamSchema, body: jsonBody(attachmentLinkKeysBodySchema, mockLinkAttachmentKeysBody()) },
    responses: { 200: json('Attachment with stored file', attachmentSchema), ...errors(409) },
  }),
  batchDeleteAttachments: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xEnabledBy: { product: 'attachment' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    xMcpTool: {
      description: 'Delete attachments by id. Their stored files are kept for the deleted-items period, then deleted with the rows.',
      approvalRequired: true,
      entity: 'attachment',
    },
    summary: 'Delete attachments',
    description:
      'Deletes one or more attachments by ID. Their stored files are kept for the deleted-items period, then deleted when the retention procedure removes the rows.',
    request: { params: tenantOrgParamSchema, body: jsonBody(idsWithStxBodySchema(), mockDeleteAttachmentsBody()) },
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
      'Signs download URLs for up to 50 private attachment files in one call, referenced by id + variant. Missing and denied ids come back in a uniform refusedIds list (no 403/404 split), and the call succeeds even when every item is rejected. Public files should use the public CDN URL directly. Requires organization context.',
    request: { params: tenantOrgParamSchema, body: jsonBody(attachmentPresignedUrlsBodySchema, mockPresignedUrlsBody()) },
    responses: { 200: json('Presigned URLs', batchResponseSchema(attachmentPresignedUrlSchema), mockPresignedUrlsResponse()) },
  }),
});
