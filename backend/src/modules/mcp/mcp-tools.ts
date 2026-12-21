// review:unreviewed

import { getOpenApiMetadata } from '@asteasolutions/zod-to-openapi';
import { type OpenAPIHono, type RouteConfig, z } from '@hono/zod-openapi';
import { type AccessScope, type AccessScopedEntityType, accessScopes, type ConfigSwitch, type EntityActionType } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import { toolAction, type XMcpTool } from '#/core/openapi-extensions';
import { createServerStx } from '#/core/stx/create-server-stx';

/** A tool as `tools/list` returns it. */
export interface McpToolDescriptor {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
  /** Extension field specifying the required token scope for upfront client authorization. */
  _meta: { scope: string };
}

/** Route JSON body on success, or the error type and detail returned by the route. */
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
  /** Runs the route as the caller, through its guards, limiters, validation and cache. */
  call: (ctx: RequestContext & OrgContext, args: unknown) => Promise<McpToolOutcome>;
}

/** Route parameters the MCP endpoint already resolved; never model input. */
const routeParams = ['tenantId', 'organizationId'];

/** Sync-engine range-fetch cursors on product lists; never model input. */
const syncQueryParams = ['afterSeq', 'untilSeq'];

const forwardedHeaders = ['authorization', 'x-forwarded-for'];

const isZodObject = (schema: unknown): schema is z.ZodObject<z.ZodRawShape> => schema instanceof z.ZodObject;

/** Path param values `new URL` resolves or collapses: the call would run another route than its tool's. */
const unroutableSegments = new Set(['', '.', '..']);

/** `stx` is never model input: the server builds one before the route's schema validates the body. */
function splitStx(schema: z.ZodType): { mcpInputSchema: z.ZodType; withServerStx: (value: unknown) => unknown } {
  if (isZodObject(schema) && 'stx' in schema.shape) {
    // Rebuild from shape because `.omit()` rejects refined objects; the route schema still validates the call.
    const { stx: _stx, ...shape } = schema.shape;
    return {
      mcpInputSchema: z.object(shape),
      withServerStx: (value) => ({ ...(isRecord(value) && value), stx: createServerStx() }),
    };
  }
  if (schema instanceof z.ZodArray) {
    const inner = splitStx(schema.element as z.ZodType);
    if (inner.mcpInputSchema !== schema.element) {
      const arrayDesc = schema.description ?? getOpenApiMetadata(schema as Parameters<typeof getOpenApiMetadata>[0])?.description;
      const rebuilt = z.array(inner.mcpInputSchema);
      return {
        mcpInputSchema: arrayDesc ? rebuilt.describe(arrayDesc) : rebuilt,
        withServerStx: (value) => (Array.isArray(value) ? value.map(inner.withServerStx) : value),
      };
    }
  }
  return { mcpInputSchema: schema, withServerStx: (value) => value };
}

/** JSON Schema for `tools/list`, preserving `.openapi({ description, example })` metadata alongside `.describe()`. */
function toJsonSchema(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => {
      const meta = zodSchema instanceof z.ZodType ? getOpenApiMetadata(zodSchema) : undefined;
      if (meta?.description && !jsonSchema.description) jsonSchema.description = meta.description;
      if (meta?.example !== undefined && jsonSchema.examples === undefined) jsonSchema.examples = [meta.example];
    },
  });
  if (io === 'input' && json.type === 'object' && json.additionalProperties === undefined) json.additionalProperties = false;
  return json;
}

/** Derives an MCP `outputSchema` from the route's 200 or 201 JSON response when it is an object schema. */
function extractOutputSchema(route: RouteConfig): Record<string, unknown> | undefined {
  const responses = route.responses as Record<string | number, { content?: Record<string, { schema?: unknown }> }> | undefined;
  const ok = responses?.[200] ?? responses?.[201] ?? responses?.['200'] ?? responses?.['201'];
  const schema = ok?.content?.['application/json']?.schema;
  if (!(schema instanceof z.ZodType)) return undefined;
  const json = toJsonSchema(schema, 'output');
  return json.type === 'object' ? json : undefined;
}

/** Converts a route response into a tool outcome, mapping rejected arguments by `field` path without exposing server internals. */
async function toOutcome(response: Response): Promise<McpToolOutcome> {
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return { ok: true, output: body };
  const problem = isRecord(body) ? body : {};
  const type = typeof problem.type === 'string' ? problem.type : undefined;
  if (response.status >= 500) return { ok: false, type: type ?? 'server_error', detail: 'Internal server error' };
  const detail = typeof problem.detail === 'string' ? problem.detail : response.statusText;
  return { ok: false, type: type ?? 'error', detail: typeof problem.field === 'string' ? `${problem.field}: ${detail}` : detail };
}

function buildTool(app: OpenAPIHono<Env>, route: RouteConfig & { 'x-enabled-by'?: ConfigSwitch }, spec: XMcpTool): McpTool {
  const name = route.operationId;
  if (!name) throw new Error(`[MCP] The tool route ${route.method} ${route.path} has no operationId`);

  const paramsSchema = route.request?.params;
  const params = isZodObject(paramsSchema)
    ? paramsSchema.omit(Object.fromEntries(routeParams.filter((key) => key in paramsSchema.shape).map((key) => [key, true])))
    : z.object({});
  const querySchema = route.request?.query;
  // Strip sync-only cursors by rebuilding the shape (`.omit()` rejects refined query schemas like `productListQuerySchema`).
  const query = isZodObject(querySchema)
    ? z.object(Object.fromEntries(Object.entries(querySchema.shape).filter(([key]) => !syncQueryParams.includes(key))))
    : z.object({});
  const media = route.request?.body?.content?.['application/json'];
  const jsonBody = media && 'schema' in media ? media.schema : undefined;
  const body = jsonBody instanceof z.ZodType ? jsonBody : undefined;
  const mcpBody = body ? splitStx(body) : undefined;
  const bodyIsObject = isZodObject(mcpBody?.mcpInputSchema);
  // A non-object body (a batch of items) nests under one key so it cannot collide with params or query.
  const bodyKey = mcpBody && !bodyIsObject ? (mcpBody.mcpInputSchema instanceof z.ZodArray ? 'items' : 'body') : undefined;

  const inputSchema = z.object({
    ...params.shape,
    ...query.shape,
    ...(bodyIsObject && isZodObject(mcpBody?.mcpInputSchema) ? mcpBody.mcpInputSchema.shape : {}),
    ...(bodyKey && mcpBody ? { [bodyKey]: mcpBody.mcpInputSchema } : {}),
  });
  const paramKeys = Object.keys(params.shape);
  const queryKeys = Object.keys(query.shape);
  const method = route.method.toUpperCase();
  const action = toolAction(method);
  const isRead = action === 'read';
  const scope = accessScopes.required(spec.entity, action);

  const outputSchema = extractOutputSchema(route);

  return {
    name,
    entity: spec.entity,
    action,
    scope,
    enabledBy: route['x-enabled-by'],
    descriptor: {
      name,
      title: route.summary,
      description: spec.description ?? route.description,
      inputSchema: toJsonSchema(inputSchema, 'input'),
      ...(outputSchema && { outputSchema }),
      // Clients prompt users before destructive calls; writes default to destructive unless opted out via `xMcpTool.destructive`.
      annotations: {
        readOnlyHint: isRead,
        destructiveHint: isRead ? false : (spec.destructive ?? true),
        idempotentHint: method !== 'POST',
        openWorldHint: false,
      },
      _meta: { scope },
    },
    call: async (ctx, args) => {
      const record: Record<string, unknown> = isRecord(args) ? args : {};
      const pick = (keys: string[]) => Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
      const rest = Object.fromEntries(Object.entries(record).filter(([key]) => !paramKeys.includes(key) && !queryKeys.includes(key)));
      const rawParams = pick(paramKeys);
      const rawQuery = pick(queryKeys);
      const rawBody = mcpBody ? mcpBody.withServerStx(bodyKey ? rest[bodyKey] : rest) : undefined;

      const unroutable = paramKeys.find((key) => unroutableSegments.has(String(rawParams[key] ?? '')));
      if (unroutable) return { ok: false, type: 'invalid_request', detail: `${unroutable}: not an id` };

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

/** Builds one MCP tool per route with `xMcpTool` on the given mounted app. */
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
