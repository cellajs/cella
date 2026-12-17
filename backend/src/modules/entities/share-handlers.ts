// review:unreviewed

import { OpenAPIHono, type z } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import type { Env } from '#/core/context';
import { visitorTenantRead } from '#/db/tenant-transaction';
import { presignSharedFilesOp } from '#/modules/attachment/operations/get-presigned-urls';
import { readSharedRow } from '#/modules/entities/operations/read-shared-product';
import { shareProductOp, shareTableOf, unshareProductOp } from '#/modules/entities/operations/share-product';
import { shareRoutes, visitorRoutes } from '#/modules/entities/share-routes';
import { mountedVisitorViews, presentShareCode, shareNotFound, type VisitorView } from '#/modules/entities/visitor-view';

/**
 * The handler app of `~share` and `~unshare` for a product type with a visitor view.
 * @throws At boot when the type declares no visitor view or its table lacks the share columns.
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
 * The handler app of `~open-share` and `~presign-share-urls`; each answers `shareNotFound` for every refusal.
 * @throws At boot when the type declares no visitor view or its table lacks the share columns.
 */
export const visitorHandlers = <S extends z.ZodType>(
  entityType: ProductEntityType,
  view: VisitorView<Record<string, unknown>, S>,
  tags: string[],
) => {
  shareTableOf(entityType);
  mountedVisitorViews.set(entityType, view);
  const { open, presign } = visitorRoutes(entityType, tags, view.schema);
  const app = new OpenAPIHono<Env>();

  app.openapi(open, async (ctx) => {
    const access = presentShareCode(ctx, ctx.req.valid('json').shareCode);
    const answer = await visitorTenantRead(ctx.req.valid('param').tenantId, async (readCtx) => {
      const row = await readSharedRow(readCtx, entityType, access);
      return row && view.schema.parse(await view.view(readCtx, row));
    });
    return answer ? ctx.json(answer, 200) : shareNotFound(ctx);
  });

  app.openapi(presign, async (ctx) => {
    const { shareCode, items } = ctx.req.valid('json');
    const access = presentShareCode(ctx, shareCode);
    const signed = await visitorTenantRead(ctx.req.valid('param').tenantId, (readCtx) =>
      presignSharedFilesOp(readCtx, entityType, access, { items }),
    );
    return signed ? ctx.json(signed, 200) : shareNotFound(ctx);
  });

  return app;
};
