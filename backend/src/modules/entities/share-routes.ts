import { accessScopes, appConfig, type ProductEntityType } from 'shared';
import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, tenantGuard } from '#/middlewares/guard';
import { singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { shareBodySchema, shareLinkSchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { tenantOrgParamSchema, validIdSchema } from '#/schemas';

/**
 * `~share` and `~unshare` on one row of a product type with a visitor view, the operations `share<Type>` and
 * `unshare<Type>`, under the `tags` of the module that mounts them at its collection path.
 */
export const shareRoutes = (entityType: ProductEntityType, tags: string[]) => {
  const idParam = appConfig.entityIdColumnKeys[entityType];
  const typeName = `${entityType.charAt(0).toUpperCase()}${entityType.slice(1)}`;
  const params = tenantOrgParamSchema.extend({ [idParam]: validIdSchema });
  const common = {
    xEnabledBy: { product: entityType },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: accessScopes.required(entityType, 'update'),
    xRateLimiter: [singlePointsLimiter],
  };

  const { [`share${typeName}`]: share } = createXRoutes(tags, {
    [`share${typeName}`]: xRoute({
      ...common,
      method: 'post',
      path: `/{${idParam}}/~share`,
      summary: `Share ${entityType}`,
      description: `Answers the link that opens this ${entityType} to whoever holds it, for a caller who may update it in an organization whose tenant shares with the public. The row keeps one link: a second call answers the same link and moves its end when it names one. The link opens the row as it is, until \`~unshare\`, its end or its deletion.`,
      request: { params, body: jsonBody(shareBodySchema) },
      responses: { 200: json('Share link', shareLinkSchema) },
    }),
  });

  const { [`unshare${typeName}`]: unshare } = createXRoutes(tags, {
    [`unshare${typeName}`]: xRoute({
      ...common,
      method: 'post',
      path: `/{${idParam}}/~unshare`,
      summary: `Unshare ${entityType}`,
      description: `Ends the share of this ${entityType}: its link opens it no more. A caller who may update the row, the one who shared it and an organization admin may end it; a row not shared answers as well.`,
      request: { params, body: jsonBody(unshareBodySchema) },
      responses: { 204: { description: 'Share ended' } },
    }),
  });

  return { share, unshare, idParam };
};
