import { z } from '@hono/zod-openapi';
import { accessScopes, appConfig, type ProductEntityType } from 'shared';
import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, publicGuard, tenantGuard } from '#/middlewares/guard';
import { presignedUrlLimiter, shareLinkLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { attachmentPresignedUrlSchema, presignShareUrlsBodySchema } from '#/modules/attachment/attachment-schema';
import { shareAnswerSchema, shareBodySchema, shareCodeBodySchema, unshareBodySchema } from '#/modules/entities/share-schema';
import { batchResponseSchema, tenantOrgParamSchema, validIdSchema } from '#/schemas';

const typeNameOf = (entityType: ProductEntityType) => `${entityType.charAt(0).toUpperCase()}${entityType.slice(1)}`;

/**
 * `~share` and `~unshare` on one row of a product type with a visitor view, the operations `share<Type>` and
 * `unshare<Type>`, under the `tags` of the module that mounts them at its collection path. Each answers the row in
 * `entitySchema`, the type's response schema.
 */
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
      responses: { 200: json('Share link', shareAnswerSchema(entityType, entitySchema)) },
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

/**
 * `~open-share` and `~presign-share-urls` of a product type with a visitor view, the operations `open<Type>Share` and
 * `presign<Type>ShareUrls`: what a visitor who presents a share code reads, in the tenant the path names. The code goes
 * in the body, out of every URL and log line.
 */
export const visitorRoutes = <S extends z.ZodType>(entityType: ProductEntityType, tags: string[], viewSchema: S) => {
  const typeName = typeNameOf(entityType);
  const params = z.object({ tenantId: validIdSchema });
  const refusals =
    "A code that opens nothing, an ended share, a deleted or unpublished row, a tenant other than the row's and a tenant that serves no public read answer the same 404, byte for byte.";
  const common = { xEnabledBy: { product: entityType }, xGuard: [publicGuard] };

  const { [`open${typeName}Share`]: open } = createXRoutes(tags, {
    [`open${typeName}Share`]: xRoute({
      ...common,
      xRateLimiter: [shareLinkLimiter],
      method: 'post',
      path: '/~open-share',
      summary: `Open shared ${entityType}`,
      description: `Answers the ${entityType} a share code opens as its visitor view: what a visitor of its share link reads, with no id but the row's own and its files'. ${refusals}`,
      request: { params, body: jsonBody(shareCodeBodySchema) },
      responses: { 200: json(`Shared ${entityType}`, viewSchema) },
    }),
  });

  const { [`presign${typeName}ShareUrls`]: presign } = createXRoutes(tags, {
    [`presign${typeName}ShareUrls`]: xRoute({
      ...common,
      xRateLimiter: [shareLinkLimiter, presignedUrlLimiter],
      method: 'post',
      path: '/~presign-share-urls',
      summary: `Get presigned URLs of a shared ${entityType}`,
      description: `Signs download URLs for up to 50 files of the ${entityType} a share code opens: the row itself when it is an attachment, and the attachments that are part of it. Every other id comes back in rejectedIds. ${refusals}`,
      request: { params, body: jsonBody(presignShareUrlsBodySchema) },
      responses: { 200: json('Presigned URLs', batchResponseSchema(attachmentPresignedUrlSchema)) },
    }),
  });

  return { open, presign };
};
