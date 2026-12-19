// review:unreviewed

import { z } from '@hono/zod-openapi';
import { accessScopes, appConfig, type ProductEntityType } from 'shared';
import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, publicGuard, tenantGuard } from '#/middlewares/guard';
import { sharedReadLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { linkCodeBodySchema, shareAnswerSchema, shareBodySchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { tenantOrgParamSchema, validIdSchema } from '#/schemas';

const typeNameOf = (entityType: ProductEntityType) => `${entityType.charAt(0).toUpperCase()}${entityType.slice(1)}`;

/** `~share` and `~unshare` routes on one row of a product type with a visitor view. */
export const shareRoutes = <S extends z.ZodType>(entityType: ProductEntityType, entitySchema: S, tags: string[]) => {
  const idParam = appConfig.entityIdColumnKeys[entityType];
  const typeName = typeNameOf(entityType);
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
      description: `Answers the link that opens this ${entityType} to whoever holds it, beside the ${entityType} as the share left it, for a caller who may update it in an organization whose tenant shares with the public. The row keeps one link: a second call answers the same link and moves its end when it names one. The link opens the row as it is, until \`~unshare\`, its end or its deletion.`,
      request: { params, body: jsonBody(shareBodySchema) },
      responses: { 200: json('Shared row', shareAnswerSchema(entityType, entitySchema)) },
    }),
  });

  const { [`unshare${typeName}`]: unshare } = createXRoutes(tags, {
    [`unshare${typeName}`]: xRoute({
      ...common,
      method: 'post',
      path: `/{${idParam}}/~unshare`,
      summary: `Unshare ${entityType}`,
      description: `Ends the share of this ${entityType} and answers it as the end left it: its link opens it no more. A caller who may update the row, the one who shared it and an organization admin may end it; a row not shared answers as well.`,
      request: { params, body: jsonBody(unshareBodySchema) },
      responses: { 200: json('Share ended', entitySchema) },
    }),
  });

  return { share, unshare, idParam };
};

/** How every visitor route refuses, as its description states it. */
export const visitorRefusals =
  "A code no row holds, a row that is not shared, an ended share, a deleted or unpublished row, a tenant other than the row's and a tenant that serves no visitor read answer the same 404, byte for byte.";

/** The tenant from the share page's path. */
export const visitorParamSchema = z.object({ tenantId: validIdSchema });

/** The visitor's `~open-share` of a shared product; a visitor route takes the link code in its body. */
export const openShareRoute = <S extends z.ZodType>(entityType: ProductEntityType, tags: string[], viewSchema: S) => {
  const typeName = typeNameOf(entityType);
  const { [`open${typeName}Share`]: open } = createXRoutes(tags, {
    [`open${typeName}Share`]: xRoute({
      xEnabledBy: { product: entityType },
      xGuard: [publicGuard],
      xRateLimiter: [sharedReadLimiter],
      method: 'post',
      path: '/~open-share',
      summary: `Open shared ${entityType}`,
      description: `Answers the shared ${entityType} that holds the link code as its visitor view: what a visitor of its short link reads, with no id but the row's own and its files'. ${visitorRefusals}`,
      request: { params: visitorParamSchema, body: jsonBody(linkCodeBodySchema) },
      responses: { 200: json(`Shared ${entityType}`, viewSchema) },
    }),
  });
  return open;
};
