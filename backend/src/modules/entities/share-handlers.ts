import { OpenAPIHono, type z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import type { Env } from '#/core/context';
import { publicTenantRead } from '#/db/tenant-context';
import { presignSharedFilesOp } from '#/modules/attachment/operations/get-presigned-urls';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { shareProductOp, shareTableOf, unshareProductOp } from '#/modules/entities/operations/share-product';
import { shareRoutes, visitorRoutes } from '#/modules/entities/share-routes';
import { setShareAnswerHeaders, shareNotFound, type VisitorView } from '#/modules/entities/visitor-view';
import { accessFrom } from '#/permissions/access';

/**
 * The handler app of `~share` and `~unshare` for a product type with a visitor view, which its module mounts at the
 * type's collection path beside its own handlers, with the type's response schema.
 * @throws At load when the type declares no visitor view or its table lacks the share columns.
 */
export const shareHandlers = <S extends z.ZodType>(entityType: ProductEntityType, entitySchema: S, tags: string[]) => {
  shareTableOf(entityType);
  const { share, unshare, idParam } = shareRoutes(entityType, entitySchema, tags);
  const app = new OpenAPIHono<Env>();

  app.openapi(share, async (ctx) => {
    const id = ctx.req.param(idParam);
    return ctx.json(await shareProductOp(ctx, entityType, id, ctx.req.valid('json')), 200);
  });

  app.openapi(unshare, async (ctx) => {
    return ctx.json(await unshareProductOp(ctx, entityType, ctx.req.param(idParam), ctx.req.valid('json')), 200);
  });

  return app;
};

/**
 * The handler app of `~open-share` and `~presign-share-urls` for a product type with a visitor view, which its module
 * mounts at `/public/tenants/:tenantId/<plural>` with the `view` it declares. Each reads under `publicTenantRead` of the
 * path's tenant, as a visitor who presents the body's code, and answers `shareNotFound` for every refusal.
 * @throws At load when the type declares no visitor view or its table lacks the share columns.
 */
export const visitorHandlers = <S extends z.ZodType>(
  entityType: ProductEntityType,
  view: VisitorView<Record<string, unknown>, S>,
  tags: string[],
) => {
  shareTableOf(entityType);
  const { open, presign } = visitorRoutes(entityType, tags, view.schema);
  const app = new OpenAPIHono<Env>();

  app.openapi(open, async (ctx) => {
    setShareAnswerHeaders(ctx);
    ctx.set('shareCode', ctx.req.valid('json').shareCode);
    const answer = await publicTenantRead(ctx.req.valid('param').tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, entityType, accessFrom(ctx));
      return row && view.schema.parse(await view.view(readCtx, row));
    });
    return answer ? ctx.json(answer, 200) : shareNotFound(ctx);
  });

  app.openapi(presign, async (ctx) => {
    setShareAnswerHeaders(ctx);
    const { shareCode, items } = ctx.req.valid('json');
    ctx.set('shareCode', shareCode);
    const signed = await publicTenantRead(ctx.req.valid('param').tenantId, (readCtx) =>
      presignSharedFilesOp(readCtx, entityType, accessFrom(ctx), { items }),
    );
    return signed ? ctx.json(signed, 200) : shareNotFound(ctx);
  });

  return app;
};
