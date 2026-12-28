// review:unreviewed

import { createHash } from 'node:crypto';
import { type RouteConfig, z } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { appConfig, type ChannelEntityType, hierarchy, type ProductEntityType } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import { checksAuthoringRules } from '#/core/openapi-validation';
import { xMiddleware } from '#/core/x-middleware';
import { maxLength } from '#/db/utils/constraints';
import { log } from '#/utils/logger';

type SingleEntityType = ChannelEntityType | ProductEntityType;

type TagList = '*' | { opaque: string; weak: boolean }[];

/** Write `If-Match`/`If-None-Match` headers captured for the row identified by the route path. */
export interface WritePreconditions {
  entityType: SingleEntityType;
  /** The path's id param before validation, lowercased like stored ids. */
  id: string;
  ifMatch?: TagList;
  ifNoneMatch?: TagList;
  evaluated: boolean;
}

/** The authorizing read: the action it asked for, and whether it holds the row lock (`forUpdate` in the write's transaction). */
export interface PreconditionRead {
  action: string;
  locked: boolean;
}

export interface PreconditionContext {
  var: Pick<Env['Variables'], 'preconditions'>;
}

/** What `createXRoute` reads off a route that acts on one channel or product. */
export interface PreconditionTarget {
  entityType: SingleEntityType;
  param: string;
  writes: boolean;
  /** True when the route's 200 response returns the entity itself with an ETag. */
  returnsEntity: boolean;
}

/** The strong entity tag of a row version: `updateStamps()` moves `updatedAt`. */
const entityTag = (entityType: string, id: string, updatedAt: string | null) =>
  `"${createHash('sha256')
    .update(`${entityType}\n${id}\n${updatedAt ?? ''}`)
    .digest('base64url')
    .slice(0, 22)}"`;

/** One list element of entity tags (RFC 9110 section 8.8.3) with the separator after it. */
const listedTag = /\s*(W\/)?"([\x21\x23-\x7e\x80-\xff]*)"\s*(?:,[\s,]*|$)/y;

/** @returns Undefined for a value that is neither `*` nor a list of at least one entity tag, or longer than a field. */
const parseTagList = (value: string): TagList | undefined => {
  if (value.length > maxLength.field) return undefined;
  const list = value.replace(/^[\s,]+/, '');
  if (list.trim() === '*') return '*';
  const tags: { opaque: string; weak: boolean }[] = [];
  listedTag.lastIndex = 0;
  while (listedTag.lastIndex < list.length) {
    const match = listedTag.exec(list);
    if (!match) return undefined;
    tags.push({ opaque: match[2], weak: !!match[1] });
  }
  return tags.length ? tags : undefined;
};

const strongMatch = (list: TagList, tag: string) => list === '*' || list.some(({ opaque, weak }) => !weak && `"${opaque}"` === tag);
const weakMatch = (list: TagList, tag: string) => list === '*' || list.some(({ opaque }) => `"${opaque}"` === tag);

const preconditionFailed = (entityType: SingleEntityType) => new AppError(412, 'precondition_failed', 'info', { entityType });

/**
 * Evaluates write preconditions once during the authorizing read after 404/403 checks (RFC 9110).
 * Row locks prevent concurrent commits before write; read-only actions compare immediately.
 * @throws AppError 412 `precondition_failed` on `If-Match` failure or `If-None-Match` match.
 * @throws When a tag list is evaluated for a write action without a row lock.
 */
export const requirePreconditions = (
  ctx: PreconditionContext,
  entityType: string,
  row: { id: string; updatedAt: string | null },
  { action, locked }: PreconditionRead,
) => {
  const conditions = ctx.var.preconditions;
  if (!conditions || conditions.evaluated || conditions.entityType !== entityType || conditions.id !== row.id) return;
  const { ifMatch, ifNoneMatch } = conditions;
  if (action !== 'read' && !locked && (Array.isArray(ifMatch) || Array.isArray(ifNoneMatch))) {
    throw new Error(`Preconditions rejected: the ${action} of one ${entityType} reads its row forUpdate in the write's transaction`);
  }
  conditions.evaluated = true;
  const tag = entityTag(entityType, row.id, row.updatedAt);
  if ((ifMatch && !strongMatch(ifMatch, tag)) || (ifNoneMatch && weakMatch(ifNoneMatch, tag))) throw preconditionFailed(conditions.entityType);
};

/**
 * For a single-entity write that writes nothing.
 * @throws AppError 412 `precondition_failed` when no read compared the preconditions.
 */
export const requirePreconditionsChecked = (ctx: PreconditionContext, entityType: SingleEntityType) => {
  const conditions = ctx.var.preconditions;
  if (!conditions || conditions.entityType !== entityType || conditions.evaluated) return;
  // `If-Match: *` alone is met by any row.
  if (Array.isArray(conditions.ifMatch) || conditions.ifNoneMatch !== undefined) throw preconditionFailed(entityType);
};

const entityTypeOfIdParam = new Map<string, SingleEntityType>(
  Object.entries(appConfig.entityIdColumnKeys).flatMap(([type, key]) =>
    hierarchy.isChannel(type) || hierarchy.isProduct(type) ? [[key, type] as const] : [],
  ),
);

/** The channel or product a route acts on by id; a `get` custom method returns no entity and is skipped. */
export const preconditionTarget = ({ method, path }: { method: string; path: string }): PreconditionTarget | undefined => {
  const match = /\/\{(\w+)\}(\/~[a-z][a-z0-9-]*)?$/.exec(path);
  const entityType = match && entityTypeOfIdParam.get(match[1]);
  if (!match || !entityType || (match[2] && method === 'get')) return undefined;
  return { entityType, param: match[1], writes: method !== 'get', returnsEntity: !match[2] && (method === 'get' || method === 'patch') };
};

const etagDescription =
  "The entity tag of this version: send it in `If-Match` to write only while nothing changed, or in `If-None-Match` to skip an unchanged read. It versions the resource's own fields, not its `included` data or counts.";

const etagHeader = { ETag: { description: etagDescription, schema: { type: 'string' as const } } };

type ParameterDoc = NonNullable<RouteConfig['parameters']>[number];

const tagListSchema = { type: 'string' as const, maxLength: maxLength.field };

/** The conditional request headers a route documents. */
export const preconditionHeaders = ({ writes }: PreconditionTarget): ParameterDoc[] => [
  ...(writes
    ? []
    : [
        {
          name: 'If-None-Match',
          in: 'header' as const,
          description: 'Entity tags from `ETag`: while the resource still has one, the response is 304 without a body.',
          schema: tagListSchema,
        },
      ]),
  {
    name: 'If-Match',
    in: 'header',
    description: writes
      ? 'Entity tags from `ETag`, or `*`: the write applies only while the resource still has one, else the response is 412.'
      : 'Entity tags from `ETag`, or `*`: unless the resource still has one, the response is 412.',
    schema: tagListSchema,
  },
];

type ResponseDoc = RouteConfig['responses'][string];

/** Adds `ETag` to a 200 entity response, plus 304 on read routes. */
export const preconditionResponses = (target: PreconditionTarget, ok: ResponseDoc | undefined) => {
  if (!target.returnsEntity || !ok || '$ref' in ok) return {};
  const headers =
    ok.headers instanceof z.ZodObject
      ? ok.headers.extend({ ETag: z.string().openapi({ description: etagDescription }) })
      : { ...ok.headers, ...etagHeader };
  return {
    200: { ...ok, headers },
    ...(!target.writes && {
      304: { description: 'Not modified\n\nThe resource still has an entity tag `If-None-Match` lists.', headers: etagHeader },
    }),
  };
};

/** Throws (500) in test mode; logs an error in all other modes. */
const authoringMistake = (problem: string) => {
  if (appConfig.mode === 'test') throw new Error(problem);
  log.error(problem);
};

const invalidHeader = (name: string, message: string) => new AppError(400, 'invalid_request', 'warn', { meta: { header: name }, message });

const readTagList = (ctx: Parameters<MiddlewareHandler<Env>>[0], name: string) => {
  const value = ctx.req.header(name);
  if (value === undefined) return undefined;
  const list = parseTagList(value);
  if (!list) throw invalidHeader(name, `${name} takes * or quoted entity tags, at most ${maxLength.field} characters.`);
  return list;
};

const versionOf = (body: unknown, entityType: string) => {
  if (typeof body !== 'object' || body === null || !('entityType' in body) || !('id' in body) || !('updatedAt' in body)) return undefined;
  const { id, updatedAt } = body;
  if (body.entityType !== entityType || typeof id !== 'string' || (typeof updatedAt !== 'string' && updatedAt !== null)) return undefined;
  return { id, updatedAt };
};

/** Date-based validators are unsupported and rejected on ETag routes (AEP-154). */
const unsupportedHeaders = ['If-Modified-Since', 'If-Unmodified-Since'];

/**
 * Conditional requests (RFC 9110 section 13) on one channel or product.
 * `no-store`: the tag does not version the body's counts and membership. `no-transform`: compression weakens the tag.
 */
export const preconditionsMiddleware = ({ entityType, param, writes, returnsEntity }: PreconditionTarget): XMiddlewareHandler =>
  xMiddleware({ functionName: 'preconditionsMiddleware', errors: [400, 412] }, async (ctx, next) => {
    for (const name of unsupportedHeaders) {
      if (ctx.req.header(name) !== undefined) throw invalidHeader(name, `${name} is not supported: send If-Match or If-None-Match.`);
    }
    const ifMatch = readTagList(ctx, 'If-Match');
    const ifNoneMatch = readTagList(ctx, 'If-None-Match');
    const conditions: WritePreconditions | undefined =
      writes && (ifMatch || ifNoneMatch)
        ? { entityType, id: (ctx.req.param(param) ?? '').toLowerCase(), ifMatch, ifNoneMatch, evaluated: false }
        : undefined;
    if (conditions) ctx.set('preconditions', conditions);

    await next();

    const route = ctx.var.operationId ?? ctx.req.path;
    if (conditions && !conditions.evaluated && ctx.res.ok) {
      authoringMistake(`${route} wrote without checking its preconditions: read its ${entityType} through getValidProduct or getValidChannel.`);
    }
    if (!returnsEntity || ctx.res.status !== 200) return;

    const version = versionOf(
      await ctx.res
        .clone()
        .json()
        .catch(() => null),
      entityType,
    );
    if (!version) {
      if (checksAuthoringRules) authoringMistake(`${route} returns 200 with no ${entityType}: its entity tag needs entityType, id and updatedAt.`);
      return;
    }
    const tag = entityTag(entityType, version.id, version.updatedAt);
    if (!writes && ifMatch && !strongMatch(ifMatch, tag)) throw preconditionFailed(entityType);
    const headers = { ETag: tag, 'Cache-Control': 'no-store, no-transform' };
    if (!writes && ifNoneMatch && weakMatch(ifNoneMatch, tag)) ctx.res = new Response(null, { status: 304, headers });
    else for (const [name, value] of Object.entries(headers)) ctx.header(name, value);
  });
