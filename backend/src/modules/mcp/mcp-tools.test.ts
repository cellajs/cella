// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { describe, expect, it } from 'vitest';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { createBaseApp } from '#/server';
import { defaultHook } from '#/utils/default-hook';
import { buildMcpTools, getMcpTools, type McpTool } from './mcp-tools';

const itemSchema = z.object({ name: z.string(), stx: z.object({ mutationId: z.string(), sourceId: z.string() }) });

const thingRoutes = createXRoutes(['things'], {
  listThings: xRoute({
    method: 'get',
    path: '/{id}',
    xGuard: [publicGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'List things',
    request: {
      params: z.object({ tenantId: z.string(), organizationId: z.string(), id: z.string() }),
      query: z.object({ q: z.string().optional(), limit: z.string().regex(/^\d+$/).transform(Number).optional() }),
    },
    responses: { 200: json('Things', z.any()) },
  }),
  createThings: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Create things',
    request: { params: z.object({ tenantId: z.string(), organizationId: z.string() }), body: jsonBody(z.array(itemSchema)) },
    responses: { 201: json('Created', z.any()) },
  }),
  refuseThing: xRoute({
    method: 'delete',
    path: '/{id}',
    xGuard: [publicGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Refuse thing',
    request: { params: z.object({ tenantId: z.string(), organizationId: z.string(), id: z.string() }) },
    responses: { 200: json('Deleted', z.any()), ...errors(404) },
  }),
});

const things = new OpenAPIHono<Env>({ defaultHook });
// Each handler echoes what the route received: a test sees the request the tool sent.
things.openapi(thingRoutes.listThings, (ctx) =>
  ctx.json({ params: ctx.req.valid('param'), query: ctx.req.valid('query'), ip: ctx.req.header('x-forwarded-for') }, 200),
);
things.openapi(thingRoutes.createThings, (ctx) => ctx.json(ctx.req.valid('json'), 201));
things.openapi(thingRoutes.refuseThing, (ctx) => {
  if (ctx.req.valid('param').id === 'broken') throw new Error('select secret from things');
  throw new AppError(404, 'not_found', 'warn');
});

const app = createBaseApp();
app.route('/:tenantId/:organizationId/things', things);
const tools = buildMcpTools(app);

/** The MCP request a tool call runs inside: its organization, its client address, no bindings. */
const ctx = {
  var: { tenantId: 'tenant-1', organizationId: 'org-1' },
  req: { url: 'http://localhost/tenant-1/org-1/mcp', header: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.7' : undefined) },
  env: undefined,
} as unknown as RequestContext & OrgContext;

const named = (name: string): McpTool => {
  const found = tools.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`${name} is not a tool`);
  return found;
};

describe('buildMcpTools', () => {
  it("derives the input from params minus the route's own ids plus the query, and runs the route", async () => {
    const list = named('listThings');
    expect(list.descriptor._meta.scope).toBe('attachment:read');
    expect(Object.keys((list.descriptor.inputSchema as { properties: object }).properties)).toEqual(['id', 'q', 'limit']);

    // The route coerces the raw query itself; the organization comes from the MCP request.
    const outcome = await list.call(ctx, { id: 'a/b', q: 'hi', limit: '5' });
    expect(outcome).toEqual({
      ok: true,
      output: { params: { tenantId: 'tenant-1', organizationId: 'org-1', id: 'a/b' }, query: { q: 'hi', limit: 5 }, ip: '203.0.113.7' },
    });
    // A refused argument answers with the route's own validation, which names it.
    expect(await list.call(ctx, { id: 'thing-1', limit: 'five' })).toMatchObject({ ok: false, detail: expect.stringMatching(/^limit: /) });
  });

  it('must not run another route via a path param that is a dot segment or empty', async () => {
    const refuse = named('refuseThing');
    const refused = { ok: false, type: 'invalid_request', detail: 'id: not an id' };
    for (const id of ['..', '.', '']) expect(await refuse.call(ctx, { id }), JSON.stringify(id)).toEqual(refused);
  });

  it('nests an array body under items and rebuilds the sync transaction per item', async () => {
    const create = named('createThings');
    expect(create.descriptor._meta.scope).toBe('attachment:write');
    expect(create.descriptor.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    expect(Object.keys((create.descriptor.inputSchema as { properties: object }).properties)).toEqual(['items']);

    // A sync transaction the model sends is replaced by the server's own, item by item.
    const outcome = await create.call(ctx, { items: [{ name: 'a', stx: { mutationId: 'model', sourceId: 'model' } }, { name: 'b' }] });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    const body = outcome.output as { name: string; stx: { mutationId: string; sourceId: string } }[];
    expect(body.map((item) => item.name)).toEqual(['a', 'b']);
    expect(body.map((item) => item.stx.sourceId)).toEqual(['server', 'server']);
    expect(body[0].stx.mutationId).not.toBe('model');
  });

  it("answers with the route's error type and message, and never with a server error's internals", async () => {
    const refuse = named('refuseThing');
    expect(refuse.descriptor.annotations.destructiveHint).toBe(true);

    expect(await refuse.call(ctx, { id: 'missing' })).toMatchObject({ ok: false, type: 'not_found' });
    const broken = await refuse.call(ctx, { id: 'broken' });
    expect(broken).toEqual({ ok: false, type: 'server_error', detail: 'Internal server error' });
  });

  it('refuses two routes with the same operation', () => {
    const twice = createBaseApp();
    twice.route('/:tenantId/:organizationId/a', things);
    twice.route('/:tenantId/:organizationId/b', things);
    expect(() => buildMcpTools(twice)).toThrow(/registered twice/);
  });

  it('preserves OpenAPI metadata, strips sync cursors, applies overrides, and derives outputSchema', () => {
    const richRoutes = createXRoutes(['things'], {
      searchThings: xRoute({
        method: 'get',
        path: '/search',
        xGuard: [publicGuard],
        xMcpTool: { entity: 'attachment', description: 'Model-specific search description.' },
        summary: 'Search things',
        description: 'OpenAPI route description.',
        request: {
          params: z.object({ tenantId: z.string(), organizationId: z.string() }),
          query: z
            .object({
              orderBy: z.enum(['name asc', 'name desc']).openapi({ description: 'Sort order.', example: 'name asc' }),
              q: z.string().describe('Search text.').openapi({ example: 'invoice' }).optional(),
              afterSeq: z.number().optional(),
              untilSeq: z.number().optional(),
            })
            .superRefine(() => {}),
        },
        responses: { 200: json('Things', z.object({ items: z.array(z.string()), nextPageToken: z.string().nullable() })) },
      }),
      addThing: xRoute({
        method: 'post',
        path: '/add',
        xGuard: [publicGuard],
        xMcpTool: { entity: 'attachment', destructive: false },
        summary: 'Add thing',
        description: 'Adds one thing.',
        request: {
          params: z.object({ tenantId: z.string(), organizationId: z.string() }),
          body: jsonBody(z.object({ name: z.string().describe('Thing name.') })),
        },
        responses: { 201: json('Added', z.object({ id: z.string() })) },
      }),
    });

    const rich = new OpenAPIHono<Env>({ defaultHook });
    rich.openapi(richRoutes.searchThings, (c) => c.json({ items: [], nextPageToken: null }, 200));
    rich.openapi(richRoutes.addThing, (c) => c.json({ id: '1' }, 201));
    const richApp = createBaseApp();
    richApp.route('/:tenantId/:organizationId/things', rich);
    const richTools = buildMcpTools(richApp);

    const search = richTools.find((t) => t.name === 'searchThings');
    if (!search) throw new Error('searchThings is not a tool');
    expect(search.descriptor.description).toBe('Model-specific search description.');
    const props = (search.descriptor.inputSchema as { properties: Record<string, { description?: string; examples?: unknown[] }> }).properties;
    expect(Object.keys(props)).toEqual(['orderBy', 'q']);
    expect(props.orderBy).toMatchObject({ description: 'Sort order.', examples: ['name asc'] });
    expect(props.q).toMatchObject({ description: 'Search text.', examples: ['invoice'] });
    expect(search.descriptor.outputSchema).toMatchObject({ type: 'object', properties: { items: { type: 'array' } } });

    const add = richTools.find((t) => t.name === 'addThing');
    expect(add?.descriptor.annotations.destructiveHint).toBe(false);
    expect(add?.descriptor.outputSchema).toMatchObject({ type: 'object', properties: { id: { type: 'string' } } });
  });
});

describe('mounted MCP tool contract', () => {
  const disallowedInputKeys = new Set(['tenantId', 'organizationId', 'stx', 'afterSeq', 'untilSeq']);

  it('gives every mounted MCP tool a concise title, description, clean inputs, and field descriptions', async () => {
    const mounted = await getMcpTools();
    expect(mounted.length).toBeGreaterThan(0);

    for (const { name, descriptor } of mounted) {
      expect(descriptor.title, `${name}: missing title`).toBeTruthy();
      expect((descriptor.title ?? '').length, `${name}: title too long`).toBeLessThanOrEqual(60);
      expect(descriptor.description, `${name}: missing description`).toBeTruthy();
      expect((descriptor.description ?? '').length, `${name}: description too long`).toBeLessThanOrEqual(380);

      const properties = (descriptor.inputSchema as { properties?: Record<string, { description?: string }> }).properties ?? {};
      for (const [key, prop] of Object.entries(properties)) {
        expect(disallowedInputKeys.has(key), `${name}: leaked plumbing key "${key}"`).toBe(false);
        expect(prop.description, `${name}.${key}: missing field description`).toBeTruthy();
      }
    }
  });
});
