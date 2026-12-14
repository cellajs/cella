// review:unreviewed

import type { MiddlewareHandler } from 'hono';
import type { AccessScope, AccessScopedEntityType, ConfigSwitch, EntityActionType } from 'shared';
import type { Env, GuardContext } from '#/core/context';
import type { RateLimitPolicy } from '#/middlewares/rate-limiter/types';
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
      'Config switch the endpoint belongs to: a service, a feature flag, a product or a sign-in method; refused before the guards while it is off',
    required: false,
    kind: 'metadata',
  },
  'x-guard': { id: 'xGuard', description: 'Authorization middleware applied to the endpoint', required: true, kind: 'middleware' },
  'x-anonymous': {
    id: 'xAnonymous',
    description:
      'An anonymous session (an account without an identity, such as a demo takes) may call the endpoint. Without it, an endpoint that binds the session to no tenant refuses one with 403 `anonymous_session_restricted`',
    required: false,
    kind: 'metadata',
  },
  'x-cache': {
    id: 'xCache',
    description: 'Answers the endpoint may give from memory, after its guards and ahead of its rate limiter',
    required: false,
    kind: 'middleware',
  },
  'x-rate-limiter': { id: 'xRateLimiter', description: 'Rate limiting rules applied to the endpoint', required: false, kind: 'middleware' },
  'x-mcp-tool': { id: 'xMcpTool', description: 'MCP tool registration metadata', required: false, kind: 'metadata' },
} as const satisfies Record<string, ExtensionMetadata>;

export type ExtensionType = keyof typeof extensionMap;

/** One OpenAPI security requirement alternative, e.g. `{ cookieAuth: [] }`. */
export type SecurityRequirement = Record<string, string[]>;

/**
 * A middleware marked by `xMiddleware`, its handler typed on what it `requires`; `P` is what it `provides`.
 * A list of them holds handlers whose envs differ, which `any` admits.
 */
// biome-ignore lint/suspicious/noExplicitAny: a Hono `Context` of one env fits no other
export interface XMiddlewareHandler<E extends Env = any, P extends readonly GuardContext[] = readonly GuardContext[]> extends MiddlewareHandler<E> {
  /** Unset on a middleware `createXRoute` derives from a route's declaration: no list names it. */
  __extensionType?: ExtensionType;
  __description?: string;
  __errors?: readonly ErrorCode[];
  __security?: SecurityRequirement[];
  __provides?: P;
  __requires?: readonly GuardContext[];
  __limiters?: XMiddlewareHandler[];
}

type MiddlewareExtensionType = { [K in ExtensionType]: (typeof extensionMap)[K]['kind'] extends 'middleware' ? K : never }[ExtensionType];

type SpecificationExtensions = Record<MiddlewareExtensionType, string[]>;

/** What one extension value documents; `policy` is a limiter's budget. */
export interface ExtensionValueMetadata {
  name?: string;
  description: string;
  policy?: RateLimitPolicy;
}

interface ExtensionEntry {
  key: string;
  id: string;
  description: string;
  values?: Record<string, ExtensionValueMetadata>;
}

/** A route opts in as an MCP tool by carrying this; the input schema derives from the route's `request`. */
export interface XMcpTool {
  /** What the tool does, written for a model */
  description: string;
  /** A hint in `_meta`; the standard annotations follow from the method. */
  approvalRequired: boolean;
  /** The entity the route acts on: with the method it names the scope a token needs (`<entity>:read` | `:write`). */
  entity: AccessScopedEntityType;
}

/** The action of an MCP tool, which with the tool's entity names the scope a token needs. */
export const toolAction = (method: string): EntityActionType => (method.toUpperCase() === 'GET' ? 'read' : 'update');

/** Route props, one per `extensionMap` entry plus `xScope`; `createXRoute` takes each out of the route config. */
export interface XRouteProps {
  /**
   * The scope an API key or access token needs, or any one of a list; `scopeGuard` refuses a key or token without one.
   * A route a key or token reaches fails at load without `xScope`, except an MCP tool route, scoped by `xMcpTool`.
   */
  xScope?: AccessScope | readonly AccessScope[];
  /** The config switch the route belongs to; `createXRoute` refuses the route while it is off, before its guards. */
  xEnabledBy?: ConfigSwitch;
  /** `createXRoute` types the handler's `ctx.var` from what these provide. */
  xGuard: MiddlewareArray;
  /** Admits an anonymous session, which a route that binds the session to no tenant refuses by default. */
  xAnonymous?: true;
  /** Runs after the guards and may answer ahead of the limiter. */
  xCache?: MiddlewareArray;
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
export const createMetadataExtensions = (config: XRouteProps): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(extensionMap)
      .filter(([, { id, kind }]) => kind === 'metadata' && config[id] !== undefined)
      .map(([key, { id }]) => [key, config[id]]),
  );

/** A route's middleware lists by spec key; a list that is not `required` is left out while it is empty. */
export function createSpecificationExtensions(getValue: (key: MiddlewareExtensionType) => string[]): Partial<SpecificationExtensions> {
  const keys = (Object.keys(extensionMap) as ExtensionType[]).filter(
    (key): key is MiddlewareExtensionType => extensionMap[key].kind === 'middleware',
  );
  const lists = keys.map((key) => [key, getValue(key)] as const).filter(([key, names]) => extensionMap[key].required || names.length > 0);
  return Object.fromEntries(lists);
}

/**
 * The spec's `x-extensions`: each extension with the values its middleware documented.
 * @param valueMetadata - Per extension type, keyed by middleware function name.
 */
export function buildExtensionEntries(valueMetadata: ReadonlyMap<string, ReadonlyMap<string, ExtensionValueMetadata>>): ExtensionEntry[] {
  return Object.entries(extensionMap).map(([key, metadata]) => {
    // The map fills in module load order, which differs between the API and the spec script.
    const values = Object.fromEntries([...(valueMetadata.get(key) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1)));
    return { key, ...metadata, ...(Object.keys(values).length > 0 ? { values } : {}) };
  });
}
