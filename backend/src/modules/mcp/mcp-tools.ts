// review:unreviewed

import { type OpenAPIHono, type RouteConfig, z } from '@hono/zod-openapi';
import { type AccessScope, type AccessScopedEntityType, accessScopes, type ConfigSwitch, type EntityActionType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import { toolAction, type XMcpTool } from '#/core/openapi-extensions';
import { createServerStx, createServerStxStamping } from '#/core/stx/create-server-stx';

/** A tool as `tools/list` returns it. */
export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean };
  /** Beyond the MCP schema: the scope a token needs, so a client can ask for it up front. */
  _meta: { scope: string; approvalRequired: boolean };
}

/** The route's JSON body, or the type and detail of the error the route answered with. */
type McpToolOutcome = { ok: true; output: unknown } | { ok: false; type: string; detail: string };

/** A route exposed to MCP clients: named and described by the route, run by the route's own handler. */
export interface McpTool {
  name: string;
  /** What the route acts on and how; the scope a token must carry follows from it (`<entity>:read` | `:write`). */
  entity: AccessScopedEntityType;
  action: EntityActionType;
  scope: AccessScope;
  /** The route's config switch (`x-enabled-by`): while it is off the server lists no such tool. */
  enabledBy?: ConfigSwitch;
  descriptor: McpToolDescriptor;
  /** Runs the route as the caller, through its guards, limiters and cache; bad arguments throw a `ZodError`. */
  call: (ctx: RequestContext & OrgContext, args: unknown) => Promise<McpToolOutcome>;
}

/** Route parameters the MCP endpoint already resolved; never model input. */
const routeParams = ['tenantId', 'organizationId'];

const forwardedHeaders = ['authorization', 'x-forwarded-for'];

const isZodObject = (schema: unknown): schema is z.ZodObject<z.ZodRawShape> => schema instanceof z.ZodObject;

/** Path param values `new URL` resolves or collapses: the call would run another route than its tool's. */
const unroutableSegments = new Set(['', '.', '..']);

/** A batch custom method's tool takes its hints from the standard method it runs per item. */
const batchedMethods: Record<string, string> = { 'batch-create': 'POST', 'batch-update': 'PATCH', 'batch-delete': 'DELETE' };

/** `stx` is never model input: the server builds one before the route's schema validates the body. */
function splitStx(schema: z.ZodType): { modelSchema: z.ZodType; withServerStx: (value: unknown) => unknown } {
  if (isZodObject(schema) && 'stx' in schema.shape) {
    // Rebuilt from the shape (`.omit()` refuses refined objects); the route's own schema still validates the call.
    const { stx: _stx, ...shape } = schema.shape;
    return {
      modelSchema: z.object(shape),
      withServerStx: (value) => {
        const record: Record<string, unknown> = isRecord(value) ? value : {};
        const stx = isRecord(record.ops) ? createServerStxStamping(record.ops) : createServerStx();
        return { ...record, stx };
      },
    };
  }
  if (schema instanceof z.ZodArray) {
    const inner = splitStx(schema.element as z.ZodType);
    if (inner.modelSchema !== schema.element) {
      return {
        modelSchema: z.array(inner.modelSchema),
        withServerStx: (value) => (Array.isArray(value) ? value.map(inner.withServerStx) : value),
      };
    }
  }
  return { modelSchema: schema, withServerStx: (value) => value };
}

/** JSON Schema for `tools/list` from the route's input schemas; an object sets `additionalProperties: false`. */
function toInputSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  if (json.type === 'object' && json.additionalProperties === undefined) json.additionalProperties = false;
  return json;
}

/** The route's answer as a tool outcome; the model never sees a server error's internals, in any mode. */
async function toOutcome(response: Response): Promise<McpToolOutcome> {
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return { ok: true, output: body };
  const type = isRecord(body) && typeof body.type === 'string' ? body.type : undefined;
  if (response.status >= 500) return { ok: false, type: type ?? 'server_error', detail: 'Internal server error' };
  return { ok: false, type: type ?? 'error', detail: isRecord(body) && typeof body.detail === 'string' ? body.detail : response.statusText };
}

function buildTool(app: OpenAPIHono<Env>, route: RouteConfig & { 'x-enabled-by'?: ConfigSwitch }, spec: XMcpTool): McpTool {
  const name = route.operationId;
  if (!name) throw new Error(`[MCP] The tool route ${route.method} ${route.path} has no operationId`);

  const paramsSchema = route.request?.params;
  const params = isZodObject(paramsSchema)
    ? paramsSchema.omit(Object.fromEntries(routeParams.filter((key) => key in paramsSchema.shape).map((key) => [key, true])))
    : z.object({});
  const querySchema = route.request?.query;
  const query = isZodObject(querySchema) ? querySchema : z.object({});
  const media = route.request?.body?.content?.['application/json'];
  const jsonBody = media && 'schema' in media ? media.schema : undefined;
  const body = jsonBody instanceof z.ZodType ? jsonBody : undefined;
  const modelBody = body ? splitStx(body) : undefined;
  const bodyIsObject = isZodObject(modelBody?.modelSchema);
  // A non-object body (a batch of items) nests under one key so it cannot collide with params or query.
  const bodyKey = modelBody && !bodyIsObject ? (modelBody.modelSchema instanceof z.ZodArray ? 'items' : 'body') : undefined;

  const inputSchema = z.object({
    ...params.shape,
    ...query.shape,
    ...(bodyIsObject && isZodObject(modelBody?.modelSchema) ? modelBody.modelSchema.shape : {}),
    ...(bodyKey && modelBody ? { [bodyKey]: modelBody.modelSchema } : {}),
  });
  const paramKeys = Object.keys(params.shape);
  const queryKeys = Object.keys(query.shape);
  const method = route.method.toUpperCase();
  const hintMethod = batchedMethods[/\/~([^/]+)$/.exec(route.path)?.[1] ?? ''] ?? method;
  const action = toolAction(method);
  const isRead = action === 'read';
  const scope = accessScopes.required(spec.entity, action);

  return {
    name,
    entity: spec.entity,
    action,
    scope,
    enabledBy: route['x-enabled-by'],
    descriptor: {
      name,
      description: spec.description,
      inputSchema: toInputSchema(inputSchema),
      annotations: { readOnlyHint: isRead, destructiveHint: !isRead && hintMethod !== 'POST', idempotentHint: hintMethod !== 'POST' },
      _meta: { scope, approvalRequired: spec.approvalRequired },
    },
    call: async (ctx, args) => {
      const record: Record<string, unknown> = isRecord(args) ? args : {};
      const pick = (keys: string[]) => Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
      const rest = Object.fromEntries(Object.entries(record).filter(([key]) => !paramKeys.includes(key) && !queryKeys.includes(key)));
      const rawParams = pick(paramKeys);
      const rawQuery = pick(queryKeys);
      const rawBody = modelBody ? modelBody.withServerStx(bodyKey ? rest[bodyKey] : rest) : undefined;

      // Each part validates against the route's own schema before the request is sent: the model gets every issue.
      params.parse(rawParams);
      query.parse(rawQuery);
      if (body) body.parse(rawBody);
      const unroutable = paramKeys.find((key) => unroutableSegments.has(String(rawParams[key] ?? '')));
      if (unroutable)
        throw new z.ZodError([{ code: 'custom', path: [unroutable], message: 'Not an id: empty, "." or ".."', input: rawParams[unroutable] }]);

      // The route parses the raw values again, like any client's.
      const values: Record<string, unknown> = { ...rawParams, tenantId: ctx.var.tenantId, organizationId: ctx.var.organizationId };
      const path = route.path.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(String(values[key] ?? '')));
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(rawQuery)) {
        if (value === undefined || value === null) continue;
        for (const item of Array.isArray(value) ? value : [value]) search.append(key, String(item));
      }
      const url = new URL(search.size ? `${path}?${search}` : path, ctx.req.url);

      const headers = new Headers({ 'content-type': 'application/json' });
      for (const header of forwardedHeaders) {
        const value = ctx.req.header(header);
        if (value) headers.set(header, value);
      }

      const request = new Request(url, { method, headers, body: rawBody === undefined ? undefined : JSON.stringify(rawBody) });
      return toOutcome(await app.fetch(request, ctx.env));
    },
  };
}

/** One tool per route carrying `xMcpTool`; pass the app the routes are mounted on, since calls go through it. */
export function buildMcpTools(app: OpenAPIHono<Env>): McpTool[] {
  const tools: McpTool[] = [];
  for (const definition of app.openAPIRegistry.definitions) {
    if (definition.type !== 'route') continue;
    const route = definition.route as RouteConfig & { 'x-mcp-tool'?: XMcpTool; 'x-enabled-by'?: ConfigSwitch };
    const spec = route['x-mcp-tool'];
    if (!spec) continue;
    const tool = buildTool(app, route, spec);
    if (tools.some((existing) => existing.name === tool.name)) throw new Error(`[MCP] Tool ${tool.name} is registered twice`);
    tools.push(tool);
  }
  return tools;
}

let appTools: Promise<readonly McpTool[]> | undefined;

/** The tools of every module route, built once; `#/routes` is imported on first use because it imports this module. */
export function getMcpTools(): Promise<readonly McpTool[]> {
  appTools ??= import('#/routes')
    .then(({ baseApp }) => buildMcpTools(baseApp))
    .catch((error) => {
      appTools = undefined;
      throw error;
    });
  return appTools;
}
