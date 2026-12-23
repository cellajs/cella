// review:unreviewed

import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '#/core/context';
import { attachmentRoutes, attachmentShareRoutes } from '#/modules/attachment/attachment-routes';
import { batchCreateAttachmentsOp } from '#/modules/attachment/operations/batch-create-attachments';
import { batchDeleteAttachmentsOp } from '#/modules/attachment/operations/batch-delete-attachments';
import { getAttachmentOp } from '#/modules/attachment/operations/get-attachment';
import { linkAttachmentKeysOp } from '#/modules/attachment/operations/link-attachment-keys';
import { listAttachmentsOp } from '#/modules/attachment/operations/list-attachments';
import { presignAttachmentShareUrlsOp, presignAttachmentUrlsOp } from '#/modules/attachment/operations/presigned-urls';
import { replaceAttachmentFileOp } from '#/modules/attachment/operations/replace-attachment-file';
import { batchUpdateAttachmentsOp, updateAttachmentOp } from '#/modules/attachment/operations/update-attachment';
import { visitorShareRead } from '#/modules/entities/operations/read-shared-product';
import { mountedVisitorViews, presentLinkCode, shareNotFound } from '#/modules/entities/visitor-view';
import { readListPage } from '#/utils/list-page';

const app = new OpenAPIHono<Env>();

app.openapi(attachmentRoutes.listAttachments, async (ctx) => {
  const query = ctx.req.valid('query');
  return ctx.json(await readListPage(ctx, query, (page) => listAttachmentsOp(ctx, query, page)), 200);
});

app.openapi(attachmentRoutes.presignAttachmentUrls, async (ctx) => ctx.json(await presignAttachmentUrlsOp(ctx, ctx.req.valid('json')), 200));

app.openapi(attachmentRoutes.getAttachment, async (ctx) => ctx.json(await getAttachmentOp(ctx, ctx.req.valid('param').attachmentId), 200));

app.openapi(attachmentRoutes.batchCreateAttachments, async (ctx) => {
  const { created, ...result } = await batchCreateAttachmentsOp(ctx, ctx.req.valid('json'));
  return ctx.json(result, created ? 201 : 200);
});

app.openapi(attachmentRoutes.batchUpdateAttachments, async (ctx) => ctx.json(await batchUpdateAttachmentsOp(ctx, ctx.req.valid('json')), 200));

app.openapi(attachmentRoutes.updateAttachment, async (ctx) => {
  return ctx.json(await updateAttachmentOp(ctx, ctx.req.valid('param').attachmentId, ctx.req.valid('json')), 200);
});

app.openapi(attachmentRoutes.linkAttachmentKeys, async (ctx) => {
  return ctx.json(await linkAttachmentKeysOp(ctx, ctx.req.valid('param').attachmentId, ctx.req.valid('json')), 200);
});

app.openapi(attachmentRoutes.replaceAttachmentFile, async (ctx) => {
  return ctx.json(await replaceAttachmentFileOp(ctx, ctx.req.valid('param').attachmentId, ctx.req.valid('json')), 200);
});

app.openapi(attachmentRoutes.batchDeleteAttachments, async (ctx) => {
  const { ids, stx } = ctx.req.valid('json');
  return ctx.json(await batchDeleteAttachmentsOp(ctx, ids, stx), 200);
});

export const attachmentHandlers = app;

const shareApp = new OpenAPIHono<Env>();

shareApp.openapi(attachmentShareRoutes.presignAttachmentShareUrls, async (ctx) => {
  const { linkCode, entityType, items } = ctx.req.valid('json');
  const access = presentLinkCode(ctx, linkCode);
  // A type whose module mounts no visitor view opens nothing, as on the short link's page.
  if (!mountedVisitorViews.has(entityType)) return shareNotFound(ctx);
  const signed = await visitorShareRead(ctx, { code: linkCode, entityType }, (readCtx) =>
    presignAttachmentShareUrlsOp(readCtx, entityType, access, { items }),
  );
  return signed ? ctx.json(signed, 200) : shareNotFound(ctx);
});

/** The visitor's handler app, mounted under `/share`; every rejection returns `shareNotFound`. */
export const attachmentShareHandlers = shareApp;
