// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import type { GenExtensionDefinition, GenExtensionValueMetadata, GenOperationExtensions, GenOperationTool } from 'sdk/docs-types';
import type { AccessScope, ConfigSwitch, EntityActionType } from 'shared';
import { objectEntries, objectKeys } from 'shared/utils/object-keys';
import type { Env, GuardContext } from '#/core/context';
import type { ErrorCode } from '#/schemas/error-response-schemas';

type MiddlewareArray = readonly XMiddlewareHandler[];

interface ExtensionMetadata {
  /** The route prop name, e.g. `xGuard`. */
  id: string;
  description: string;
  /** Required on every route. */
  required: boolean;
  /** `middleware` joins the handler chain; `metadata` passes through to the spec. */
  kind: 'middleware' | 'metadata';
}

/** The extensions the OpenAPI spec exposes, in the order they apply to a request. */
const extensionMap = {
  'x-enabled-by': {
    id: 'xEnabledBy',
    description:
      'Config switch the endpoint belongs to: a service, a feature flag, a product or a sign-in method; rejected before the guards while it is off',
    required: false,
    kind: 'metadata',
  },
  'x-guard': { id: 'xGuard', description: 'Authorization middleware applied to the endpoint', required: true, kind: 'middleware' },
  'x-anonymous': {
    id: 'xAnonymous',
    description:
      'An anonymous session (an unproven account, such as a demo takes) may call the endpoint. Without it, an endpoint that binds the session to no tenant rejects one with 403 `anonymous_session_restricted`',
    required: false,
    kind: 'metadata',
  },
  'x-rate-limiter': { id: 'xRateLimiter', description: 'Rate limiting rules applied to the endpoint', required: false, kind: 'middleware' },
  'x-mcp-tool': { id: 'xMcpTool', description: 'MCP tool registration metadata', required: false, kind: 'metadata' },
} as const satisfies Record<keyof GenOperationExtensions, ExtensionMetadata>;

export type ExtensionType = keyof typeof extensionMap;

/** One OpenAPI security requirement alternative, e.g. `{ cookieAuth: [] }`. */
export type SecurityRequirement = Record<string, string[]>;

/**
 * A middleware made by `xMiddleware`, its handler typed on what it `requires`; `P` is what it `provides`.
 * A list of them holds handlers whose envs differ, which `any` admits.
 */
// biome-ignore lint/suspicious/noExplicitAny: a Hono `Context` of one env fits no other
export interface XMiddlewareHandler<E extends Env = any, P extends readonly GuardContext[] = readonly GuardContext[]> extends MiddlewareHandler<E> {
  /** Unset on middleware derived by `createXRoute` from a route declaration. */
  __extensionType?: ExtensionType;
  __description?: string;
  __errors?: readonly ErrorCode[];
  __security?: SecurityRequirement[];
  __provides?: P;
  __requires?: readonly GuardContext[];
  __limiters?: XMiddlewareHandler[];
}

type MiddlewareExtensionType = { [K in ExtensionType]: (typeof extensionMap)[K]['kind'] extends 'middleware' ? K : never }[ExtensionType];

/** A route opts in as an MCP tool by carrying this; the rest of the tool derives from the route. */
export type XMcpTool = GenOperationTool;

/** MCP tool action, combined with the tool's entity to form the required access scope. */
export const toolAction = (method: string): EntityActionType => (method.toUpperCase() === 'GET' ? 'read' : 'update');

/** Route props, one per `extensionMap` entry plus `xScope`; `createXRoute` takes each out of the route config. */
export interface XRouteProps {
  /**
   * Required access scope (or list of accepted scopes) for API keys and access tokens; `scopeGuard` rejects mismatches.
   * Required at boot on key- or token-reachable routes unless scoped by `xMcpTool`.
   */
  xScope?: AccessScope | readonly AccessScope[];
  /** Config switch governing the route; `createXRoute` rejects requests while off, before guards run. */
  xEnabledBy?: ConfigSwitch;
  /** `createXRoute` types the handler's `ctx.var` from what these provide. */
  xGuard: MiddlewareArray;
  /** Admits anonymous sessions, which routes without a tenant binding reject by default. */
  xAnonymous?: true;
  /** Default for a `get`: `readLimiter`. */
  xRateLimiter?: MiddlewareArray;
  /** Offers the route to MCP clients as a tool; its guards must accept an access token. */
  xMcpTool?: XMcpTool;
}

export type ExtensionPropId = keyof XRouteProps;

/** The middleware a route's extension props hold, in the order they apply. */
export const collectExtensionMiddleware = (config: XRouteProps): XMiddlewareHandler[] =>
  Object.values(extensionMap)
    .filter((extension) => extension.kind === 'middleware')
    .flatMap(({ id }) => config[id] ?? []);

/** The metadata extensions a route declares, under their spec keys (`xMcpTool` as `x-mcp-tool`). */
export const createMetadataExtensions = (config: XRouteProps): Omit<GenOperationExtensions, MiddlewareExtensionType> => ({
  ...(config.xEnabledBy && { 'x-enabled-by': config.xEnabledBy }),
  ...(config.xAnonymous && { 'x-anonymous': config.xAnonymous }),
  ...(config.xMcpTool && { 'x-mcp-tool': config.xMcpTool }),
});

/** Route middleware names grouped by spec key; optional empty lists are omitted. */
export function createSpecificationExtensions(xMiddlewares: XMiddlewareHandler[]): Pick<GenOperationExtensions, MiddlewareExtensionType> {
  const keys = objectKeys(extensionMap).filter((key): key is MiddlewareExtensionType => extensionMap[key].kind === 'middleware');
  const lists = keys
    .map((key) => [key, xMiddlewares.filter((mw) => mw.__extensionType === key && mw.name).map((mw) => mw.name)] as const)
    .filter(([key, names]) => extensionMap[key].required || names.length > 0);
  return Object.fromEntries(lists);
}

/**
 * The spec's `x-extensions`: each extension with the values its middleware documented.
 * @param valueMetadata - Per extension type, by middleware function name.
 */
export function buildExtensionEntries(valueMetadata: ReadonlyMap<string, ReadonlyMap<string, GenExtensionValueMetadata>>): GenExtensionDefinition[] {
  return objectEntries(extensionMap).map(([key, metadata]) => {
    // The map fills in module load order, which differs between the API and the spec script.
    const values = Object.fromEntries([...(valueMetadata.get(key) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1)));
    return { key, ...metadata, ...(Object.keys(values).length > 0 ? { values } : {}) };
  });
}
