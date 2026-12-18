// review:unreviewed

import { createRoute, z } from '@hono/zod-openapi';
import { toSnakeCase } from 'drizzle-orm/casing';
import type { MiddlewareHandler } from 'hono';
import { type AccessScope, accessScopes, hierarchy } from 'shared';
import type { Env, GuardContext, GuardEnv, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import {
  collectExtensionMiddleware,
  createMetadataExtensions,
  createSpecificationExtensions,
  type ExtensionPropId,
  type SecurityRequirement,
  toolAction,
  type XMcpTool,
  type XMiddlewareHandler,
  type XRouteProps,
} from '#/core/openapi-extensions';
import {
  checksAuthoringRules,
  recordCustomVerb,
  recordDocumentedErrors,
  recordPatchBody,
  recordResponseSchemas,
  requireNoAncestorColumns,
  undeclaredResponseMembers,
} from '#/core/openapi-validation';
import { preconditionHeaders, preconditionResponses, preconditionsMiddleware, preconditionTarget } from '#/core/preconditions';
import { configSwitchMiddleware } from '#/middlewares/config-switch';
import { anonymousGuard } from '#/middlewares/guard/anonymous-guard';
import { scopeGuard } from '#/middlewares/guard/scope-guard';
import { readLimiter } from '#/middlewares/rate-limiter/limiters';
import { type ErrorCode, sharedErrorResponses } from '#/schemas/error-response-schemas';

/** On a 302 or 303 route, `appErrorHandler` redirects any refusal to this error page; a handler may set another. */
const errorPageMiddleware: MiddlewareHandler<Env> = async (ctx, next) => {
  ctx.set('errorPagePath', '/auth/error');
  await next();
};

/** Runs first: the error handler reads `operationId` to check the documented statuses and to label refusals by operation. */
const operationMiddleware =
  (operationId: string): MiddlewareHandler<Env> =>
  async (ctx, next) => {
    ctx.set('operationId', operationId);
    await next();
    if (checksAuthoringRules) await requireDeclaredResponse(ctx, operationId);
  };

/**
 * Checks a 2xx JSON answer against its response schema; a cached range answer was checked when first served.
 * @throws AppError 500 `server_error` naming the members the schema does not declare.
 */
const requireDeclaredResponse = async (ctx: RequestContext, operationId: string) => {
  const { res } = ctx;
  if (res.status < 200 || res.status >= 300 || res.headers.has('X-Range-Answer')) return;
  if (!res.headers.get('Content-Type')?.startsWith('application/json')) return;
  const message = undeclaredResponseMembers(operationId, res.status, await res.clone().json());
  if (message) throw new AppError(500, 'server_error', 'error', { message });
};

type RouteOpts = Parameters<typeof createRoute>[0] & XRouteProps & { operationId: string };

/** A session is never narrowed: only the API key and the access token schemes carry a route's scope. */
const scopedSchemes = new Set(['apiKey', 'oauth2']);
const takesKeyOrToken = (requirement: SecurityRequirement) => Object.keys(requirement).some((scheme) => scopedSchemes.has(scheme));

/** Repeats an API key's or access token's requirement once per scope: OpenAPI reads a list of requirements as alternatives. */
const withScopes = (requirement: SecurityRequirement, scopes: AccessScope[]): SecurityRequirement[] =>
  takesKeyOrToken(requirement)
    ? scopes.map((scope) =>
        Object.fromEntries(Object.entries(requirement).map(([scheme, held]) => [scheme, scopedSchemes.has(scheme) ? [scope] : held])),
      )
    : [requirement];

/**
 * Typed with every shared error status for `ctx.json(body, status)`; the document lists only the answered ones.
 * It never reads `createRoute`'s return: a route that breaks that constraint fails at its own `.openapi()` call.
 */
type XRoute<R extends Definition> = Omit<R, ExtensionPropId | 'middleware'> & {
  responses: Omit<typeof sharedErrorResponses, keyof R['responses']>;
  middleware: [MiddlewareHandler<GuardChainEnv<R['xGuard']>>];
};

/** The env a route's guards leave for its handler: what each guard `provides` is present. */
type GuardChainEnv<G extends readonly XMiddlewareHandler[]> = GuardEnv<ProvidedBy<G[number]>>;
type ProvidedBy<H> = H extends { __provides?: infer P extends readonly GuardContext[] } ? P[number] : never;

/** Refuses a route at boot where a middleware reads context (`requires`) that no earlier guard provides. */
const validateGuardOrder = (route: string, chain: XMiddlewareHandler[]) => {
  const provided = new Set<GuardContext>();
  for (const mw of chain) {
    const missing = mw.__requires?.filter((key) => !provided.has(key)) ?? [];
    if (missing.length) {
      throw new Error(
        `[routes] ${route}: ${mw.name} reads the ${missing.join(' and ')} that an earlier guard sets. Put that guard before it in xGuard.`,
      );
    }
    for (const key of mw.__provides ?? []) provided.add(key);
  }
};

/** An anonymous session reaches tenant routes by membership, other authenticated routes only with `xAnonymous`. */
const keepsAnonymousOut = (route: string, provided: Set<GuardContext>, admits: boolean): boolean => {
  const actsOutsideTenant = provided.has('actor') && !provided.has('tenant');
  if (admits && !actsOutsideTenant) {
    throw new Error(
      `[routes] ${route}: xAnonymous on a route an anonymous session reaches anyway (no actor guard, or a tenant guard binds it). Drop it.`,
    );
  }
  return actsOutsideTenant && !admits;
};

const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Kebab case split into words the way drizzle names columns: `serviceAccount` becomes `service-account`. */
const toKebabCase = (text: string) => toSnakeCase(text).replaceAll('_', '-');

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Whether `operationId` leads with the verb's first word and holds its other words after it, in order. */
const namesVerb = (operationId: string, verb: string) => {
  const [first, ...rest] = verb.split('-');
  let from = first.length;
  return (
    operationId.startsWith(first) &&
    rest.every((word) => {
      const at = operationId.indexOf(capitalize(word), from);
      from = at + word.length;
      return at >= 0;
    })
  );
};

/** Refuses at boot a route that breaks the API's resource conventions (aep.dev). */
const validateRouteShape = (route: string, { method, path, operationId, request }: RouteOpts) => {
  const refuse = (problem: string): never => {
    throw new Error(`[routes] ${route}: ${problem}`);
  };
  if (method === 'put')
    refuse('put replaces a whole resource, which no route offers. Make it a patch, or a post custom method (/~verb) for an action.');
  if ((method === 'get' || method === 'delete') && request?.body)
    refuse(`a ${method} carries no request body. Move its input into the query, or make it a post custom method (/~verb).`);
  const segments = path.split('/').filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    if (/^\{\w+\}$/.test(segment) || segment === '-' || segment === '.well-known') continue;
    if (segment.startsWith('~')) {
      const verb = segment.slice(1);
      if (index < segments.length - 1) refuse(`the custom method ${segment} is not the last segment. End the path with it.`);
      if (!kebabCase.test(verb)) refuse(`the custom verb "${verb}" is not lowercase kebab-case. Rename it, such as ~${toKebabCase(verb)}.`);
      if (method !== 'post' && method !== 'get') refuse(`the custom method ${segment} is a ${method}. Make it a post, or a get when it is safe.`);
      if (!namesVerb(operationId, verb)) {
        refuse(
          `the operationId does not lead with the verb of ${segment}. Rename the route to start with "${verb.split('-')[0]}" and hold the verb's other words in order, as ~batch-delete takes batchDeleteOrganizations.`,
        );
      }
      continue;
    }
    if (segment.includes(':'))
      refuse(`the segment "${segment}" holds a colon. Declare a custom method as the last segment /~verb: the server routes :verb there.`);
    if (!kebabCase.test(segment)) refuse(`the segment "${segment}" is not lowercase kebab-case. Rename it, such as "${toKebabCase(segment)}".`);
  }
};

const firstSegment = (path: string) => path.split('/').find(Boolean) ?? '';

/**
 * Refuses at boot a mount that lets a param shadow the modules mounted after it, or whose path is not kebab-case.
 * @param routePaths - The mounted app's own route paths, in Hono syntax (`/:id`).
 */
export const validateMountPath = (path: string, routePaths: string[]) => {
  const refuse = (problem: string): never => {
    throw new Error(`[routes] The mount path ${path}: ${problem}`);
  };
  if (firstSegment(path).startsWith(':')) {
    refuse(
      'it starts with a param, which would answer for the paths of every module mounted after it. Start it with a literal segment, such as /tenants/:tenantId.',
    );
  }
  if (firstSegment(path) === '') {
    const shadowing = routePaths.find((routePath) => firstSegment(routePath).startsWith(':'));
    if (shadowing) {
      refuse(
        `its route ${shadowing} starts with a param, which would answer for the paths of every module mounted after it. Give the route a literal first segment, or mount the module under one.`,
      );
    }
  }
  for (const segment of path.split('/').filter(Boolean)) {
    if (segment.startsWith(':') || segment === '-' || kebabCase.test(segment)) continue;
    refuse(`the segment "${segment}" is not lowercase kebab-case. Rename it, such as "${toKebabCase(segment)}".`);
  }
};

const pickShared = <C extends ErrorCode>(codes: Iterable<C>): Pick<typeof sharedErrorResponses, C> =>
  Object.fromEntries([...codes].map((code) => [code, sharedErrorResponses[code]])) as Pick<typeof sharedErrorResponses, C>;

/** The error statuses a route's chain answers with before its handler, each with what answers it. */
const chainErrors = (config: RouteOpts, chain: XMiddlewareHandler[]): Map<ErrorCode, string> => {
  const owners = new Map<ErrorCode, string>();
  const claim = (code: ErrorCode, owner: string) => {
    if (!owners.has(code)) owners.set(code, owner);
  };
  if (config.request) claim(400, 'request validation');
  if (config.request?.body) {
    claim(413, 'the body limit');
    claim(415, 'request validation');
  }
  for (const mw of chain) for (const code of mw.__errors ?? []) claim(code, mw.name);
  return owners;
};

/**
 * Wraps `createRoute` with the extension middleware, documented in OpenAPI as `x-*` properties.
 * The config switch runs ahead of the guards: a route that is off never shows how it authenticates.
 * The route's own `middleware` runs after the guards and the preconditions: it may read the actor.
 * @link https://github.com/honojs/middleware/tree/main/packages/zod-openapi#configure-middleware-for-each-endpoint
 */
export const createXRoute = <P extends string, R extends Omit<RouteOpts, 'path'> & { path: P }>(config: R): XRoute<R> => {
  const route = `${config.operationId} (${config.method} ${config.path})`;
  validateRouteShape(route, config);
  const verb = /\/~([^/]+)$/.exec(config.path)?.[1];
  if (verb) recordCustomVerb(verb);
  const patchMedia = config.method === 'patch' ? config.request?.body?.content['application/json'] : undefined;
  if (patchMedia && 'schema' in patchMedia) recordPatchBody(config.operationId, patchMedia.schema);
  // A read declares a limiter only where its own budget differs from the read pace.
  const limited = config.method === 'get' && !config.xRateLimiter?.length ? { ...config, xRateLimiter: [readLimiter] } : config;
  const [authGuard, ...listed] = collectExtensionMiddleware(limited);
  const existing = [config.middleware ?? []].flat();
  const target = preconditionTarget(config);
  // Checked on the route, so no channel's update body can skip it.
  if (patchMedia && 'schema' in patchMedia && target?.answersEntity && hierarchy.isChannel(target.entityType)) {
    const { schema } = patchMedia;
    if (!(schema instanceof z.ZodObject))
      throw new Error(`[routes] ${route}: a channel's update body is a z.object, whose fields are checked at boot.`);
    requireNoAncestorColumns(target.entityType, 'update body', Object.keys(schema.shape));
  }
  if (config.xCache?.length && (existing.length > 0 || target)) {
    const [skipped, fix] =
      existing.length > 0
        ? ['its own middleware', 'move that check into xGuard, which runs ahead of xCache, or drop xCache']
        : ['its precondition check (ETag and If-Match)', 'drop xCache from a route for one entity'];
    throw new Error(`[routes] ${route}: xCache answers a cache hit before ${skipped} runs, which the hit would skip. Fix: ${fix}.`);
  }

  if (!authGuard?.__provides?.some((key) => key === 'actor' || key === 'public')) {
    throw new Error(
      `[routes] ${route}: xGuard does not start with a guard that proves who acts. Start it with one that authenticates, or with publicGuard for a route anyone may call.`,
    );
  }
  // Security follows the first guard: it authenticates or admits anyone.
  const guardSecurity = authGuard.__security;
  if (!guardSecurity) throw new Error(`[routes] ${route}: ${authGuard.name} declares no schemes it accepts. Give its xMiddleware a security.`);
  const declared = config.xScope ?? (config.xMcpTool && accessScopes.required(config.xMcpTool.entity, toolAction(config.method)));
  const scopes = declared ? [declared].flat() : [];
  // The first guard's security decides who reaches the route; the route's own `security` does not.
  const keyReachable = guardSecurity.some(takesKeyOrToken);
  if (keyReachable && !scopes.length) {
    throw new Error(
      `[routes] ${route}: an API key or access token reaches it, but it declares no scope. Give it xScope, or xMcpTool for an MCP tool.`,
    );
  }

  // Ahead of the listed guards: an anonymous session, or an API key or access token outside the scopes, is refused for that reason.
  const provided = new Set(config.xGuard.flatMap((guard) => guard.__provides ?? []));
  const derived = [
    ...(keepsAnonymousOut(route, provided, config.xAnonymous === true) ? [anonymousGuard] : []),
    ...(keyReachable ? [scopeGuard(scopes)] : []),
  ];
  const configSwitch = config.xEnabledBy ? [configSwitchMiddleware(config.xEnabledBy)] : [];
  const preconditions = target ? [preconditionsMiddleware(target)] : [];
  // Everything that can refuse the request ahead of validation, in the order it runs.
  const chain = [...configSwitch, authGuard, ...derived, ...listed, ...preconditions, ...existing];
  const isXMiddleware = (mw: MiddlewareHandler): mw is XMiddlewareHandler => '__extensionType' in mw;
  // The document lists each `xMiddleware` with its errors and, after a guard, the limiters it runs itself.
  const xMiddlewares = chain.filter(isXMiddleware).flatMap((mw) => [mw, ...(mw.__limiters ?? [])]);
  validateGuardOrder(route, xMiddlewares);

  // The operation name and the error page are set ahead of the config switch: every refusal finds both.
  const errorPage = '302' in config.responses || '303' in config.responses ? [errorPageMiddleware] : [];
  // zod-openapi types a handler's env from this list: typed as one handler holding what the guards provide.
  const middleware = [operationMiddleware(config.operationId), ...errorPage, ...chain] as [MiddlewareHandler<GuardChainEnv<R['xGuard']>>];
  const specificationExtensions = createSpecificationExtensions(xMiddlewares);

  const owners = chainErrors(config, xMiddlewares);
  for (const [code, owner] of owners) {
    if (config.responses[code] === sharedErrorResponses[code]) {
      throw new Error(`[routes] ${route}: errors(${code}) repeats the ${code} that ${owner} answers with. Drop it.`);
    }
  }
  const responses = { ...pickShared(owners.keys()), ...config.responses, ...(target && preconditionResponses(target, config.responses[200])) };
  recordResponseSchemas(config.operationId, responses);
  recordDocumentedErrors(
    config.operationId,
    Object.keys(responses)
      .map(Number)
      .filter((status) => status >= 400 && status < 500),
  );

  const security = scopes.length ? guardSecurity.flatMap((requirement) => withScopes(requirement, scopes)) : guardSecurity;

  // An MCP call carries only the caller's access token: a tool route whose guards take none can never run.
  const accepted = config.security ?? security;
  if (config.xMcpTool && accepted.length && !accepted.some((requirement) => 'oauth2' in requirement)) {
    const schemes = accepted.flatMap((requirement) => Object.keys(requirement)).join(', ');
    throw new Error(
      `[MCP] The tool route ${route} takes no access token: its guards accept ${schemes} only. ` +
        'Guard it with actorGuard or machineGuard, or remove xMcpTool.',
    );
  }

  // Extension props leave the route config: middleware, `x-*` keys and `security` carry them.
  const {
    xCache: _cache,
    xGuard: _guard,
    xAnonymous: _anonymous,
    xRateLimiter: _rateLimiter,
    xMcpTool: _tool,
    xEnabledBy: _enabledBy,
    xScope: _scope,
    middleware: _own,
    ...routeConfig
  } = config;
  const parameters = target ? { parameters: [...(config.parameters ?? []), ...preconditionHeaders(target)] } : {};
  const cleanConfig = { ...routeConfig, ...parameters, ...createMetadataExtensions(config) };

  return createRoute({ security, ...cleanConfig, responses, middleware, ...specificationExtensions });
};

interface JsonResponse<S extends z.ZodType> {
  description: string;
  content: { 'application/json': { schema: S; example?: z.output<S> } };
}

/**
 * A JSON response; pass `example` only when the schema's own example does not fit, or an inline schema has none.
 * @param description A label of a few words; after a blank line, an optional detail the docs show when the row opens.
 */
export const json = <S extends z.ZodType>(description: string, schema: S, example?: z.output<S>): JsonResponse<S> => ({
  description,
  content: { 'application/json': example === undefined ? { schema } : { schema, example } },
});

/** The `200` label of a product batch create that inserted no row. */
export const replayedCreateLabel =
  'Nothing created\n\nThis request inserted no row. The body returns the rows an earlier attempt created (an idempotent replay) and lists the ids it refused.';

/** Shared error responses for the statuses a handler throws; `createXRoute` documents the chain's statuses itself. */
export const errors = <C extends ErrorCode>(...codes: C[]): Pick<typeof sharedErrorResponses, C> => pickShared(codes);

interface JsonBody<S extends z.ZodType> {
  required: true;
  content: { 'application/json': { schema: S; example?: unknown } };
}

/** A required JSON request body; an `example` that does not parse with `schema` throws when the module loads. */
export const jsonBody = <S extends z.ZodType>(schema: S, example?: z.input<S>): JsonBody<S> => {
  if (example === undefined) return { required: true, content: { 'application/json': { schema } } };
  const parsed = schema.safeParse(example);
  if (!parsed.success) throw new Error(`A request body example does not match its schema: ${parsed.error.message}`);
  return { required: true, content: { 'application/json': { schema, example } } };
};

/** Route options before `createXRoutes` adds the module's `tags`; `operationId` defaults to the route name. */
interface DefinitionOpts extends Omit<RouteOpts, 'path' | 'operationId' | 'tags'> {
  operationId?: string;
}

interface Definition extends DefinitionOpts {
  path: string;
}

type XRoutes<T extends Record<string, Definition>> = { [K in keyof T]: XRoute<T[K] & { tags: string[] }> };

/** `T`, refusing a key `Shape` lacks: a literal read into a type parameter skips the excess property check. */
type OnlyKeysOf<T, Shape> = T & Record<Exclude<keyof T, keyof Shape>, never>;

/** One route of a `createXRoutes` module: keeps its literal types. */
export const xRoute = <P extends string, R extends DefinitionOpts & { path: P }>(
  config: OnlyKeysOf<R, Definition> & { xMcpTool?: OnlyKeysOf<R['xMcpTool'], XMcpTool> },
): R => config;

/** Gives every route the module's `tags`, and an `operationId` of its route name unless the definition names one. */
export const createXRoutes = <T extends Record<string, Definition>>(tags: string[], definitions: T): XRoutes<T> =>
  Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => [key, createXRoute({ operationId: key, tags, ...definition })]),
  ) as XRoutes<T>;
