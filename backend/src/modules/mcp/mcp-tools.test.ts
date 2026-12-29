// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { describe, expect, it } from 'vitest';
import { AppError } from '#/core/app-error';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { mockUuid } from '#/mocks/mock-ids';
import { stxBaseSchema } from '#/schemas/sync-transaction-schemas';
import { createBaseApp } from '#/server';
import { defaultHook } from '#/utils/default-hook';
import { buildMcpTools, getMcpTools, type McpTool } from './mcp-tools';

const itemSchema = z.object({ name: z.string(), stx: stxBaseSchema.optional() });

/** Accepts every request as one with an access token: a tool takes its scope from a route that accepts one. */
const tokenProofGuard = xMiddleware(
  { functionName: 'tokenProofGuard', type: 'x-guard', security: [{ oauth2: [] }], provides: ['actor'] },
  async (ctx, next) => {
    ctx.set('actor', { kind: 'user', id: mockUuid(), bindings: [], scopes: null, authMethod: 'passkey', connectionId: null });
    await next();
  },
);

const thingRoutes = createXRoutes(['things'], {
  listThings: xRoute({
    method: 'get',
    path: '/{id}',
    xGuard: [tokenProofGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'List things',
    request: {
      params: z.object({ organizationId: z.string(), id: z.string() }),
      query: z.object({ q: z.string().optional(), limit: z.string().regex(/^\d+$/).transform(Number).optional() }),
    },
    responses: { 200: json('Things', z.any()) },
  }),
  createThings: xRoute({
    method: 'post',
    path: '/',
    xGuard: [tokenProofGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Create things',
    request: { params: z.object({ organizationId: z.string() }), body: jsonBody(z.array(itemSchema)) },
    responses: { 201: json('Created', z.any()) },
  }),
  previewThings: xRoute({
    method: 'post',
    path: '/~preview',
    xGuard: [tokenProofGuard],
    xScope: 'attachment:read',
    xMcpTool: { entity: 'attachment' },
    summary: 'Preview things',
    request: { params: z.object({ organizationId: z.string() }), body: jsonBody(z.object({ q: z.string() })) },
    responses: { 200: json('Preview', z.any()) },
  }),
  rejectThing: xRoute({
    method: 'delete',
    path: '/{id}',
    xGuard: [tokenProofGuard],
    xMcpTool: { entity: 'attachment' },
    summary: 'Reject thing',
    request: { params: z.object({ organizationId: z.string(), id: z.string() }) },
    responses: { 200: json('Deleted', z.any()), ...errors(404) },
  }),
});

const things = new OpenAPIHono<Env>({ defaultHook });
// Each handler echoes what the route received: a test sees the request the tool sent.
things.openapi(thingRoutes.listThings, (ctx) =>
  ctx.json({ params: ctx.req.valid('param'), query: ctx.req.valid('query'), ip: ctx.req.header('x-forwarded-for') }, 200),
);
things.openapi(thingRoutes.createThings, (ctx) => ctx.json(ctx.req.valid('json'), 201));
things.openapi(thingRoutes.previewThings, (ctx) => ctx.json(ctx.req.valid('json'), 200));
things.openapi(thingRoutes.rejectThing, (ctx) => {
  if (ctx.req.valid('param').id === 'broken') throw new Error('select secret from things');
  throw new AppError(404, 'not_found', 'warn');
});

const app = createBaseApp();
app.route('/:organizationId/things', things);
const tools = buildMcpTools(app);

/** The MCP request a tool call runs inside: its organization, its client address, no bindings. */
const ctx = {
  var: { organizationId: 'org-1' },
  req: { url: 'http://localhost/organizations/org-1/mcp', header: (name: string) => (name === 'x-forwarded-for' ? '203.0.113.7' : undefined) },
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
      output: { params: { organizationId: 'org-1', id: 'a/b' }, query: { q: 'hi', limit: 5 }, ip: '203.0.113.7' },
    });
    // A rejected argument gets the route's own validation error, which identifies it.
    expect(await list.call(ctx, { id: 'thing-1', limit: 'five' })).toMatchObject({ ok: false, detail: expect.stringMatching(/^limit: /) });
  });

  it('rejects an argument the tool does not have, which would return the unfiltered list', async () => {
    const outcome = await named('listThings').call(ctx, { id: 'thing-1', search: 'x' });
    expect(outcome).toEqual({ ok: false, type: 'invalid_request', detail: 'search: unknown argument' });
  });

  it('lists a post whose route declares a read scope as a read', () => {
    const { _meta, annotations } = named('previewThings').descriptor;
    expect(_meta.scope).toBe('attachment:read');
    expect(annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
  });

  it('must not run another route via a path param that is a dot segment, empty or a custom method', async () => {
    const reject = named('rejectThing');
    const rejected = { ok: false, type: 'invalid_request', detail: 'id: not an id' };
    for (const id of ['..', '.', '', 'thing-1:archive', ':batch-delete'])
      expect(await reject.call(ctx, { id }), JSON.stringify(id)).toEqual(rejected);
  });

  it('nests an array body under items, without the field times of an item', async () => {
    const create = named('createThings');
    expect(create.descriptor._meta.scope).toBe('attachment:write');
    expect(create.descriptor.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
    const { properties } = create.descriptor.inputSchema as { properties: { items: { items: { properties: object } } } };
    expect(Object.keys(properties)).toEqual(['items']);
    expect(Object.keys(properties.items.items.properties)).toEqual(['name']);

    expect(await create.call(ctx, { items: [{ name: 'a' }, { name: 'b' }] })).toEqual({ ok: true, output: [{ name: 'a' }, { name: 'b' }] });
  });

  it("responds with the route's error type and message, and never with a server error's internals", async () => {
    const reject = named('rejectThing');
    expect(reject.descriptor.annotations.destructiveHint).toBe(true);

    expect(await reject.call(ctx, { id: 'missing' })).toMatchObject({ ok: false, type: 'not_found' });
    const broken = await reject.call(ctx, { id: 'broken' });
    expect(broken).toEqual({ ok: false, type: 'server_error', detail: 'Internal server error' });
  });

  it('rejects two routes with the same operation', () => {
    const twice = createBaseApp();
    twice.route('/:organizationId/a', things);
    twice.route('/:organizationId/b', things);
    expect(() => buildMcpTools(twice)).toThrow(/registered twice/);
  });

  it('preserves OpenAPI metadata, strips sync cursors, applies overrides, and derives outputSchema', () => {
    const richRoutes = createXRoutes(['things'], {
      searchThings: xRoute({
        method: 'get',
        path: '/search',
        xGuard: [tokenProofGuard],
        xMcpTool: { entity: 'attachment', description: 'Model-specific search description.' },
        summary: 'Search things',
        description: 'OpenAPI route description.',
        request: {
          params: z.object({ organizationId: z.string() }),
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
        xGuard: [tokenProofGuard],
        xMcpTool: { entity: 'attachment', destructive: false },
        summary: 'Add thing',
        description: 'Adds one thing.',
        request: {
          params: z.object({ organizationId: z.string() }),
          body: jsonBody(z.object({ name: z.string().describe('Thing name.') })),
        },
        responses: { 201: json('Added', z.object({ id: z.string() })) },
      }),
    });

    const rich = new OpenAPIHono<Env>({ defaultHook });
    rich.openapi(richRoutes.searchThings, (c) => c.json({ items: [], nextPageToken: null }, 200));
    rich.openapi(richRoutes.addThing, (c) => c.json({ id: '1' }, 201));
    const richApp = createBaseApp();
    richApp.route('/:organizationId/things', rich);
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

  it('forbids no member in an output schema: a client checks results against the list it cached', async () => {
    const outputs = (await getMcpTools()).flatMap(({ descriptor }) => descriptor.outputSchema ?? []);
    expect(outputs.length).toBeGreaterThan(0);
    expect(JSON.stringify(outputs)).not.toContain('"additionalProperties":false');
  });
});
