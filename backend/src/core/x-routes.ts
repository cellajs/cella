// review:unreviewed

import { createRoute, z } from '@hono/zod-openapi';
import { toSnakeCase } from 'drizzle-orm/casing';
import type { MiddlewareHandler } from 'hono';
import { type AccessScope, accessScopes, type ConfigSwitch, hierarchy } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env, GuardContext, GuardEnv, RequestContext } from '#/core/context';
import {
  collectExtensionMiddleware,
  createMetadataExtensions,
  createSpecificationExtensions,
  type ExtensionPropId,
  type SecurityRequirement,
  type XMcpTool,
  type XMiddlewareHandler,
  type XRouteProps,
} from '#/core/openapi-extensions';
import { noteCustomVerb, notePatchBody, requireNoAncestorColumns } from '#/core/openapi-validation';
import { preconditionHeaders, preconditionResponses, preconditionsMiddleware, preconditionTarget } from '#/core/preconditions';
import { checksAuthoringRules, noteDocumentedErrors, noteResponseSchemas, undeclaredResponseMembers } from '#/core/response-checks';
import { configSwitchMiddleware } from '#/middlewares/config-switch';
import { anonymousGuard } from '#/middlewares/guard/anonymous-guard';
import { scopeGuard } from '#/middlewares/guard/scope-guard';
import { readLimiter } from '#/middlewares/rate-limiter/limiters';
import { type ErrorCode, sharedErrorResponses } from '#/schemas/error-response-schemas';

/** Sets the default error redirect page for 302/303 routes; handlers may override it. */
const errorPageMiddleware: MiddlewareHandler<Env> = async (ctx, next) => {
  ctx.set('errorPagePath', '/auth/error');
  await next();
};

/** Sets `operationId` first for error status validation and rejection tagging. */
const operationMiddleware =
  (operationId: string): MiddlewareHandler<Env> =>
  async (ctx, next) => {
    ctx.set('operationId', operationId);
    await next();
    if (checksAuthoringRules) await requireDeclaredResponse(ctx, operationId);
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
 * Typed with all shared error statuses for `ctx.json`; the OpenAPI document only lists declared ones.
 * Never reads `createRoute`'s return type: mismatches fail at the route's `.openapi()` call.
 */
type XRoute<R extends Definition> = Omit<R, ExtensionPropId | 'middleware'> & {
  responses: Omit<typeof sharedErrorResponses, keyof R['responses']>;
  middleware: [MiddlewareHandler<GuardChainEnv<R['xGuard']>>];
};

/** The env a route's guards leave for its handler: what each guard `provides` is present. */
type GuardChainEnv<G extends readonly XMiddlewareHandler[]> = GuardEnv<ProvidedBy<G[number]>>;
type ProvidedBy<H> = H extends { __provides?: infer P extends readonly GuardContext[] } ? P[number] : never;

const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Splits camelCase to kebab-case matching Drizzle column naming (`serviceAccount` -> `service-account`). */
const toKebabCase = (text: string) => toSnakeCase(text).replaceAll('_', '-');

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const firstSegment = (path: string) => path.split('/').find(Boolean) ?? '';

/** Route options before `createXRoutes` adds the module's `tags`; `operationId` defaults to the route name. */
interface DefinitionOpts extends Omit<RouteOpts, 'path' | 'operationId' | 'tags'> {
  operationId?: string;
}

interface Definition extends DefinitionOpts {
  path: string;
}

type XRoutes<T extends Record<string, Definition>> = { [K in keyof T]: XRoute<T[K] & { tags: string[] }> };

/** What a module declares once for all its routes; a module without a config switch passes its tags alone. */
export interface ModuleRouteProps {
  tags: string[];
  /** `{ product }` in a product module; a route's own `xEnabledBy` has to be on besides it. */
  xEnabledBy: ConfigSwitch;
}

/** Applies the module's tags and config switch, and defaults each route's `operationId` to its key name. */
export function createXRoutes<T extends Record<string, Definition>>(module: string[] | ModuleRouteProps, definitions: T): XRoutes<T> {
  const { tags, xEnabledBy } = Array.isArray(module) ? { tags: module, xEnabledBy: undefined } : module;
  return Object.fromEntries(
    Object.entries(definitions).map(([key, definition]) => [key, createXRoute({ operationId: key, tags, ...definition }, xEnabledBy)]),
  ) as XRoutes<T>;
}

const pickShared = <C extends ErrorCode>(codes: Iterable<C>): Pick<typeof sharedErrorResponses, C> =>
  Object.fromEntries([...codes].map((code) => [code, sharedErrorResponses[code]])) as Pick<typeof sharedErrorResponses, C>;

/**
 * Wraps `createRoute` with the extension middleware, documented in OpenAPI as `x-*` properties.
 * The config switches run ahead of the guards: a route that is off never shows how it authenticates.
 * The route's own `middleware` runs after the guards and the preconditions: it may read the actor.
 * @param moduleSwitch - The switch of the route's module, which `createXRoutes` passes.
 * @link https://github.com/honojs/middleware/tree/main/packages/zod-openapi#configure-middleware-for-each-endpoint
 */
export function createXRoute<P extends string, R extends Omit<RouteOpts, 'path'> & { path: P }>(config: R, moduleSwitch?: ConfigSwitch): XRoute<R> {
  const route = `${config.operationId} (${config.method} ${config.path})`;
  validateRouteShape(route, config);
  const verb = /\/~([^/]+)$/.exec(config.path)?.[1];
  if (verb) noteCustomVerb(verb);
  const patchMedia = config.method === 'patch' ? config.request?.body?.content['application/json'] : undefined;
  if (patchMedia && 'schema' in patchMedia) notePatchBody(config.operationId, patchMedia.schema);
  // A read declares a limiter only where its own budget differs from the read pace.
  const limited = config.method === 'get' && !config.xRateLimiter?.length ? { ...config, xRateLimiter: [readLimiter] } : config;
  const [authGuard, ...listed] = collectExtensionMiddleware(limited);
  const existing = [config.middleware ?? []].flat();
  const target = preconditionTarget(config);
  // Checked on the route to ensure no channel update body can bypass it.
  if (patchMedia && 'schema' in patchMedia && target?.returnsEntity && hierarchy.isChannel(target.entityType)) {
    const { schema } = patchMedia;
    if (!(schema instanceof z.ZodObject))
      throw new Error(`[routes] ${route}: a channel's update body is a z.object, whose fields are checked at boot.`);
    requireNoAncestorColumns(target.entityType, 'update body', Object.keys(schema.shape));
  }

  if (!authGuard?.__provides?.some((key) => key === 'actor' || key === 'public')) {
    throw new Error(
      `[routes] ${route}: xGuard does not start with a guard that proves who acts. Start it with one that authenticates, or with publicGuard for a route anyone may call.`,
    );
  }
  // Security follows the first guard: it authenticates or admits anyone.
  const guardSecurity = authGuard.__security;
  if (!guardSecurity) throw new Error(`[routes] ${route}: ${authGuard.name} declares no schemes it accepts. Give its xMiddleware a security.`);
  // An MCP tool without `xScope` takes its entity's read scope on a `get` and its write scope on any other method.
  const toolAction = config.method === 'get' ? 'read' : 'update';
  const declared = config.xScope ?? (config.xMcpTool && accessScopes.required(config.xMcpTool.entity, toolAction));
  const scopes = declared ? [declared].flat() : [];
  // The first guard's security decides who reaches the route; the route's own `security` does not.
  const keyReachable = guardSecurity.some(takesKeyOrToken);
  if (keyReachable && !scopes.length) {
    throw new Error(
      `[routes] ${route}: an API key or access token reaches it, but it declares no scope. Give it xScope, or xMcpTool for an MCP tool.`,
    );
  }

  // Placed ahead of listed guards to reject anonymous sessions and out-of-scope tokens early.
  const provided = new Set(config.xGuard.flatMap((guard) => guard.__provides ?? []));
  const derived = [
    ...(keepsAnonymousOut(route, provided, config.xAnonymous === true) ? [anonymousGuard] : []),
    ...(keyReachable ? [scopeGuard(scopes)] : []),
  ];
  const configSwitches = [moduleSwitch, config.xEnabledBy].flatMap((on) => (on ? [configSwitchMiddleware(on)] : []));
  const preconditions = target ? [preconditionsMiddleware(target)] : [];
  // Middleware that can reject the request before validation, in execution order.
  const chain = [...configSwitches, authGuard, ...derived, ...listed, ...preconditions, ...existing];
  const isXMiddleware = (mw: MiddlewareHandler): mw is XMiddlewareHandler => '__extensionType' in mw;
  // The document lists each `xMiddleware` with its errors and, after a guard, the limiters it runs itself.
  const xMiddlewares = chain.filter(isXMiddleware).flatMap((mw) => [mw, ...(mw.__limiters ?? [])]);
  validateGuardOrder(route, xMiddlewares);

  // Operation id and error page run before the config switches for all rejections.
  const errorPage = '302' in config.responses || '303' in config.responses ? [errorPageMiddleware] : [];
  // zod-openapi types a handler's env from this list: typed as one handler holding what the guards provide.
  const middleware = [operationMiddleware(config.operationId), ...errorPage, ...chain] as [MiddlewareHandler<GuardChainEnv<R['xGuard']>>];
  const specificationExtensions = createSpecificationExtensions(xMiddlewares);

  const owners = chainErrors(config, xMiddlewares);
  for (const [code, owner] of owners) {
    if (config.responses[code] === sharedErrorResponses[code]) {
      throw new Error(`[routes] ${route}: errors(${code}) repeats the ${code} that ${owner} responds with. Drop it.`);
    }
  }
  const responses = { ...pickShared(owners.keys()), ...config.responses, ...(target && preconditionResponses(target, config.responses[200])) };
  noteResponseSchemas(config.operationId, responses);
  noteDocumentedErrors(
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

  // Strip extension props from route config (carried by middleware, `x-*` keys, and `security`).
  const {
    xGuard: _guard,
    xAnonymous: _anonymous,
    xRateLimiter: _rateLimiter,
    xMcpTool: _tool,
    xEnabledBy: ownSwitch,
    xScope: _scope,
    middleware: _own,
    ...routeConfig
  } = config;
  const parameters = target ? { parameters: [...(config.parameters ?? []), ...preconditionHeaders(target)] } : {};
  // The document lists both switches in one object, each under its own key.
  const xEnabledBy = moduleSwitch && ownSwitch ? { ...moduleSwitch, ...ownSwitch } : (moduleSwitch ?? ownSwitch);
  const cleanConfig = { ...routeConfig, ...parameters, ...createMetadataExtensions({ ...config, xEnabledBy }) };

  return createRoute({ security, ...cleanConfig, responses, middleware, ...specificationExtensions });
}

/** Rejects at boot any route violating aep.dev resource conventions. */
function validateRouteShape(route: string, { method, path, operationId, request }: RouteOpts) {
  const rejectRoute = (problem: string): never => {
    throw new Error(`[routes] ${route}: ${problem}`);
  };
  if (method === 'put')
    rejectRoute('put replaces a whole resource, which no route offers. Make it a patch, or a post custom method (/~verb) for an action.');
  if ((method === 'get' || method === 'delete') && request?.body)
    rejectRoute(`a ${method} carries no request body. Move its input into the query, or make it a post custom method (/~verb).`);
  const segments = path.split('/').filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    if (/^\{\w+\}$/.test(segment) || segment === '-' || segment === '.well-known') continue;
    if (segment.startsWith('~')) {
      const verb = segment.slice(1);
      if (index < segments.length - 1) rejectRoute(`the custom method ${segment} is not the last segment. End the path with it.`);
      if (!kebabCase.test(verb)) rejectRoute(`the custom verb "${verb}" is not lowercase kebab-case. Rename it, such as ~${toKebabCase(verb)}.`);
      if (method !== 'post' && method !== 'get')
        rejectRoute(`the custom method ${segment} is a ${method}. Make it a post, or a get when it is safe.`);
      if (!holdsVerb(operationId, verb)) {
        rejectRoute(
          `the operationId does not lead with the verb of ${segment}. Rename the route to start with "${verb.split('-')[0]}" and hold the verb's other words in order, as ~batch-delete takes batchDeleteOrganizations.`,
        );
      }
      continue;
    }
    if (segment.includes(':'))
      rejectRoute(`the segment "${segment}" holds a colon. Declare a custom method as the last segment /~verb: the server routes :verb there.`);
    if (!kebabCase.test(segment)) rejectRoute(`the segment "${segment}" is not lowercase kebab-case. Rename it, such as "${toKebabCase(segment)}".`);
  }
}

/** Whether `operationId` leads with the verb's first word and holds its other words after it, in order. */
function holdsVerb(operationId: string, verb: string) {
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
}

/** An anonymous session reaches tenant routes by membership, other authenticated routes only with `xAnonymous`. */
function keepsAnonymousOut(route: string, provided: Set<GuardContext>, admits: boolean): boolean {
  const actsOutsideTenant = provided.has('actor') && !provided.has('tenant');
  if (admits && !actsOutsideTenant) {
    throw new Error(
      `[routes] ${route}: xAnonymous on a route an anonymous session reaches anyway (no actor guard, or a tenant guard binds it). Drop it.`,
    );
  }
  return actsOutsideTenant && !admits;
}

/** Rejects at boot any route where middleware reads `requires` context not provided earlier. */
function validateGuardOrder(route: string, chain: XMiddlewareHandler[]) {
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
}

/**
 * Checks a 2xx JSON response against its response schema.
 * @throws AppError 500 `server_error` listing undeclared response members.
 */
async function requireDeclaredResponse(ctx: RequestContext, operationId: string) {
  const { res } = ctx;
  if (res.status < 200 || res.status >= 300) return;
  if (!res.headers.get('Content-Type')?.startsWith('application/json')) return;
  const message = undeclaredResponseMembers(operationId, res.status, await res.clone().json());
  if (message) throw new AppError(500, 'server_error', 'error', { message });
}

/** Error statuses returned by a route's middleware chain before the handler, mapped to their source. */
function chainErrors(config: RouteOpts, chain: XMiddlewareHandler[]): Map<ErrorCode, string> {
  const owners = new Map<ErrorCode, string>();
  const claim = (code: ErrorCode, owner: string) => {
    owners.getOrInsert(code, owner);
  };
  if (config.request) claim(400, 'request validation');
  if (config.request?.body) {
    claim(413, 'the body limit');
    claim(415, 'request validation');
  }
  for (const mw of chain) for (const code of mw.__errors ?? []) claim(code, mw.name);
  return owners;
}

/** Rejects keys absent from `Shape` when excess property checks are bypassed via type parameters. */
type OnlyKeysOf<T, Shape> = T & Record<Exclude<keyof T, keyof Shape>, never>;

/** One route of a `createXRoutes` module: keeps its literal types. */
export const xRoute = <P extends string, R extends DefinitionOpts & { path: P }>(
  config: OnlyKeysOf<R, Definition> & { xMcpTool?: OnlyKeysOf<R['xMcpTool'], XMcpTool> },
): R => config;

interface JsonBody<S extends z.ZodType> {
  required: true;
  content: { 'application/json': { schema: S; example?: unknown } };
}

/** A required JSON request body; an `example` that does not parse with `schema` throws when the module loads. */
export function jsonBody<S extends z.ZodType>(schema: S, example?: z.input<S>): JsonBody<S> {
  if (example === undefined) return { required: true, content: { 'application/json': { schema } } };
  const parsed = schema.safeParse(example);
  if (!parsed.success) throw new Error(`A request body example does not match its schema: ${parsed.error.message}`);
  return { required: true, content: { 'application/json': { schema, example } } };
}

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

/** Shared error responses for the statuses a handler throws; `createXRoute` documents the chain's statuses itself. */
export const errors = <C extends ErrorCode>(...codes: C[]): Pick<typeof sharedErrorResponses, C> => pickShared(codes);

/**
 * Rejects at boot a mount with a leading param (which shadows later modules) or non-kebab-case segments.
 * @param routePaths - The mounted app's own route paths, in Hono syntax (`/:id`).
 */
export function validateMountPath(path: string, routePaths: string[]) {
  const rejectMount = (problem: string): never => {
    throw new Error(`[routes] The mount path ${path}: ${problem}`);
  };
  if (firstSegment(path).startsWith(':')) {
    rejectMount(
      'it starts with a param, which would match the paths of every module mounted after it. Start it with a literal segment, such as /organizations/:organizationId.',
    );
  }
  if (firstSegment(path) === '') {
    const shadowing = routePaths.find((routePath) => firstSegment(routePath).startsWith(':'));
    if (shadowing) {
      rejectMount(
        `its route ${shadowing} starts with a param, which would match the paths of every module mounted after it. Give the route a literal first segment, or mount the module under one.`,
      );
    }
  }
  for (const segment of path.split('/').filter(Boolean)) {
    if (segment.startsWith(':') || segment === '-' || kebabCase.test(segment)) continue;
    rejectMount(`the segment "${segment}" is not lowercase kebab-case. Rename it, such as "${toKebabCase(segment)}".`);
  }
}

/** The `200` label of a product batch create that inserted no row. */
export const replayedCreateLabel =
  'Nothing created\n\nThis request inserted no row. The body returns the rows an earlier attempt created (an idempotent replay) and lists the ids it rejected.';
