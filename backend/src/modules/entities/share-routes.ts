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
      description: `Creates or updates a public share link for this ${entityType} and returns the link with the updated ${entityType}. Requires update permission in a tenant with public sharing enabled. Calling again returns the existing link and updates its expiration when specified; the link stays active until unshared, expired, or deleted.`,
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
      description: `Revokes the public share link for this ${entityType} and returns the updated ${entityType}. Allowed for callers with update permission, the user who shared it, or an organization admin; succeeds idempotently if already unshared.`,
      request: { params, body: jsonBody(unshareBodySchema) },
      responses: { 200: json('Share revoked', entitySchema) },
    }),
  });

  return { share, unshare, idParam };
};

/** How every visitor route refuses, as its description states it. */
export const visitorRefusals =
  'Returns an identical 404 when the link code is unknown, unshared, expired, deleted, unpublished, or belongs to a different tenant or a tenant with visitor access disabled.';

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
      description: `Returns the visitor view of the shared ${entityType} matching the link code, exposing only the item's ID and its attachment IDs. ${visitorRefusals}`,
      request: { params: visitorParamSchema, body: jsonBody(linkCodeBodySchema) },
      responses: { 200: json(`Shared ${entityType}`, viewSchema) },
    }),
  });
  return open;
};
