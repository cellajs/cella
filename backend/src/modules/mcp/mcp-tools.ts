// review:unreviewed

import { getOpenApiMetadata } from '@asteasolutions/zod-to-openapi';
import { type OpenAPIHono, type RouteConfig, z } from '@hono/zod-openapi';
import type { GenOperationExtensions } from 'sdk/docs-types';
import type { ConfigSwitch } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import type { XMcpTool } from '#/core/openapi-extensions';
import { apiErrorSchema } from '#/schemas/api-error-schemas';

/** A tool as `tools/list` returns it. */
export interface McpToolDescriptor {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: false };
  /** Extension field listing the token scopes the route accepts, any one of them, for upfront client authorization; empty on a public route. */
  _meta: { scope: string };
}

/** Route JSON body on success, the scope the route's `scopeGuard` found missing, or the route's error type and detail. */
type McpToolOutcome = { ok: true; output: unknown } | { ok: false; missingScope: string } | { ok: false; type: string; detail: string };

/** A route exposed to MCP clients: named and described by the route, run by the route's own handler. */
export interface McpTool {
  name: string;
  /** The route's config switch (`x-enabled-by`): while it is off the server lists no such tool. */
  enabledBy?: ConfigSwitch;
  descriptor: McpToolDescriptor;
  /** Runs the route as the caller, through its guards, limiters, validation and cache. */
  call: (ctx: RequestContext & OrgContext, args: unknown) => Promise<McpToolOutcome>;
}

/** Route parameters the MCP endpoint already resolved; never model input. */
const routeParams = ['organizationId'];

/** Sync-engine range-fetch cursors on product lists; never model input. */
const syncQueryParams = ['afterSeq', 'untilSeq'];

const forwardedHeaders = ['authorization', 'x-forwarded-for'];

const isZodObject = (schema: unknown): schema is z.ZodObject<z.ZodRawShape> => schema instanceof z.ZodObject;

/** Whether a path param value would run another route than its tool's: `new URL` resolves dots, and a colon starts a custom method. */
const isUnroutable = (value: string) => value === '' || value === '.' || value === '..' || value.includes(':');

/** Problem members left out of an outcome's detail: every fixed one but `entityType`, and `field`, which leads the text. */
const omittedMembers = new Set([...Object.keys(apiErrorSchema.omit({ entityType: true }).shape), 'field']);

let appTools: Promise<readonly McpTool[]> | undefined;

/** The tools of every module route, built once; `#/routes` is imported on first use because it imports this module. */
export function getMcpTools(): Promise<readonly McpTool[]> {
  appTools ??= import('#/routes')
    .then(({ apiApp }) => buildMcpTools(apiApp))
    .catch((error) => {
      appTools = undefined;
      throw error;
    });
  return appTools;
}

/** Builds one MCP tool per route with `xMcpTool` on the given mounted app. */
export function buildMcpTools(app: OpenAPIHono<Env>): McpTool[] {
  const tools: McpTool[] = [];
  for (const definition of app.openAPIRegistry.definitions) {
    if (definition.type !== 'route') continue;
    const route: RouteConfig & GenOperationExtensions = definition.route;
    const spec = route['x-mcp-tool'];
    if (!spec) continue;
    const tool = buildTool(app, route, spec);
    if (tools.some((existing) => existing.name === tool.name)) throw new Error(`[MCP] Tool ${tool.name} is registered twice`);
    tools.push(tool);
  }
  return tools;
}

function buildTool(app: OpenAPIHono<Env>, route: RouteConfig & GenOperationExtensions, spec: XMcpTool): McpTool {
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
  const mcpBody = body ? withoutStx(body) : undefined;
  // A non-object body (a batch of items) nests under one key so it cannot collide with params or query.
  const bodyKey = mcpBody && !isZodObject(mcpBody) ? (mcpBody instanceof z.ZodArray ? 'items' : 'body') : undefined;

  const inputSchema = z.object({
    ...params.shape,
    ...query.shape,
    ...(isZodObject(mcpBody) ? mcpBody.shape : {}),
    ...(bodyKey && mcpBody ? { [bodyKey]: mcpBody } : {}),
  });
  const paramKeys = Object.keys(params.shape);
  const queryKeys = Object.keys(query.shape);
  const method = route.method.toUpperCase();
  // `createXRoute` writes the scopes the route's guard checks into its `security`, one alternative each.
  const scopes = (route.security ?? []).flatMap(({ oauth2 = [] }) => oauth2);
  // A public route declares no scope: its method tells a read from a write.
  const isRead = scopes.length ? scopes.every((scope) => scope.endsWith(':read')) : method === 'GET';

  const outputSchema = extractOutputSchema(route);

  return {
    name,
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
        idempotentHint: isRead || method !== 'POST',
        openWorldHint: false,
      },
      _meta: { scope: scopes.join(' ') },
    },
    call: async (ctx, args) => {
      const record: Record<string, unknown> = isRecord(args) ? args : {};
      // The route never sees a key the tool lacks: a dropped filter would return the unfiltered list as a success.
      const unknownKey = Object.keys(record).find((key) => !Object.hasOwn(inputSchema.shape, key));
      if (unknownKey !== undefined) return { ok: false, type: 'invalid_request', detail: `${unknownKey}: unknown argument` };

      const pick = (keys: string[]) => Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
      const rest = Object.fromEntries(Object.entries(record).filter(([key]) => !paramKeys.includes(key) && !queryKeys.includes(key)));
      const rawParams = pick(paramKeys);
      const rawQuery = pick(queryKeys);
      const rawBody = mcpBody && (bodyKey ? rest[bodyKey] : rest);

      const unroutable = paramKeys.find((key) => isUnroutable(String(rawParams[key] ?? '')));
      if (unroutable) return { ok: false, type: 'invalid_request', detail: `${unroutable}: not an id` };

      const values: Record<string, unknown> = { ...rawParams, organizationId: ctx.var.organizationId };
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
      return toOutcome(await app.fetch(request, { ...ctx.env, mcpToolCall: true }));
    },
  };
}

/** `schema` without `stx`, which is never model input: a field sent without a time counts as edited on arrival. */
function withoutStx(schema: z.ZodType): z.ZodType {
  if (isZodObject(schema) && 'stx' in schema.shape) {
    // Rebuild from shape because `.omit()` rejects refined objects; the route schema still validates the call.
    const { stx: _stx, ...shape } = schema.shape;
    return z.object(shape);
  }
  if (schema instanceof z.ZodArray) {
    const item = withoutStx(schema.element as z.ZodType);
    if (item !== schema.element) {
      const arrayDesc = schema.description ?? getOpenApiMetadata(schema as Parameters<typeof getOpenApiMetadata>[0])?.description;
      const rebuilt = z.array(item);
      return arrayDesc ? rebuilt.describe(arrayDesc) : rebuilt;
    }
  }
  return schema;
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

/** JSON Schema for `tools/list`, open to new members in an output, preserving `.openapi({ description, example })` metadata alongside `.describe()`. */
function toJsonSchema(schema: z.ZodType, io: 'input' | 'output'): Record<string, unknown> {
  const json = z.toJSONSchema(schema, {
    io,
    unrepresentable: 'any',
    override: ({ zodSchema, jsonSchema }) => {
      const meta = zodSchema instanceof z.ZodType ? getOpenApiMetadata(zodSchema) : undefined;
      if (meta?.description && !jsonSchema.description) jsonSchema.description = meta.description;
      if (meta?.example !== undefined && jsonSchema.examples === undefined) jsonSchema.examples = [meta.example];
      // A client validates results against the tool list it cached: a closed object would reject a member added since.
      if (io === 'output' && jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties;
    },
  });
  if (io === 'input' && json.type === 'object' && json.additionalProperties === undefined) json.additionalProperties = false;
  return json;
}

/**
 * Converts a route response into a tool outcome, mapping rejected arguments by `field` path without exposing server internals.
 * The detail ends with the problem's other members as JSON, such as `retryAfter` or `reason`; a 5xx adds `retryAfter` alone.
 */
async function toOutcome(response: Response): Promise<McpToolOutcome> {
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (response.ok) return { ok: true, output: body };
  const problem = isRecord(body) ? body : {};
  if (response.status === 403 && problem.reason === 'insufficient_scope' && typeof problem.scope === 'string')
    return { ok: false, missingScope: problem.scope };
  const type = typeof problem.type === 'string' ? problem.type : undefined;
  const failed = response.status >= 500;
  const members = Object.entries(problem).filter(([key]) => (failed ? key === 'retryAfter' : !omittedMembers.has(key)));
  const suffix = members.length ? ` ${JSON.stringify(Object.fromEntries(members))}` : '';
  if (failed) return { ok: false, type: type ?? 'server_error', detail: `Internal server error${suffix}` };
  const detail = `${typeof problem.detail === 'string' ? problem.detail : response.statusText}${suffix}`;
  return { ok: false, type: type ?? 'error', detail: typeof problem.field === 'string' ? `${problem.field}: ${detail}` : detail };
}
