import { OpenAPIHono } from '@hono/zod-openapi';
import type { ProductEntityType } from 'shared';
import type { Env } from '#/core/context';
import { shareProductOp, shareTableOf, unshareProductOp } from '#/modules/entities/operations/share-product';
import { shareRoutes } from '#/modules/entities/share-routes';

/**
 * The handler app of `~share` and `~unshare` for a product type with a visitor view, which its module mounts at the
 * type's collection path beside its own handlers.
 * @throws At load when the type declares no visitor view or its table lacks the share columns.
 */
export const shareHandlers = (entityType: ProductEntityType, tags: string[]) => {
  shareTableOf(entityType);
  const { share, unshare, idParam } = shareRoutes(entityType, tags);
  const app = new OpenAPIHono<Env>();

  app.openapi(share, async (ctx) => {
    const id = ctx.req.param(idParam);
    return ctx.json(await shareProductOp(ctx, entityType, id, ctx.req.valid('json')), 200);
  });

  app.openapi(unshare, async (ctx) => {
    await unshareProductOp(ctx, entityType, ctx.req.param(idParam), ctx.req.valid('json'));
    return ctx.body(null, 204);
  });

  return app;
};
