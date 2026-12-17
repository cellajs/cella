// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import type { Env, OrgContext, RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { baseDb } from '#/db/db';
import { publicGuard } from '#/middlewares/guard';
import { answerMcpMessage, InsufficientScopeError, type JsonRpcMessage, protocolVersions } from '#/modules/mcp/mcp-server';
import { buildMcpTools, type McpToolDescriptor } from '#/modules/mcp/mcp-tools';
import { createBaseApp } from '#/server';
import { defaultHook } from '#/utils/default-hook';

/** Transport behavior needs no session, only an actor carrying scopes. */
const contextWith = (scopes: string[] | null) =>
  ({
    var: { actor: { kind: 'service_account', scopes }, tenantId: 'tenant-1', organizationId: 'org-1' },
    req: { url: 'http://localhost/tenant-1/org-1/mcp', header: () => undefined },
    env: undefined,
  }) as unknown as RequestContext & OrgContext;

const { baseApp } = await import('#/routes');
const appTools = buildMcpTools(baseApp);
const handle = (scopes: string[] | null, message: JsonRpcMessage) => answerMcpMessage(contextWith(scopes), message, appTools);

describe('mcp-server', () => {
  it('responds to initialize with protocol version, capabilities, and server info', async () => {
    const res = await handle(null, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(res).not.toBeNull();
    const result = res?.result as Record<string, unknown>;
    expect(result.protocolVersion).toBeTypeOf('string');
    expect(result.capabilities).toMatchObject({ tools: { listChanged: false } });
    expect(result.serverInfo).toHaveProperty('name');
  });

  // MCP lifecycle: the requested revision when the server implements it, else another it does; never one it does not.
  it.each([
    ['2025-06-18', '2025-06-18'],
    ['2026-07-28', protocolVersions[0]],
    ['2099-01-01', protocolVersions[0]],
    [undefined, protocolVersions[0]],
  ])('answers initialize asking for %s with %s', async (requested, answered) => {
    const res = await handle(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: requested } });
    expect(res?.result).toMatchObject({ protocolVersion: answered });
  });

  it('answers a request with a null id as invalid, never as a notification', async () => {
    const res = await handle(null, { jsonrpc: '2.0', id: null, method: 'tools/list' });
    expect(res).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
  });

  it('answers GET and DELETE with 405 and the method it allows, so a client opens no stream and ends no session', async () => {
    // An MCP client sends its token on both, and a DELETE carries no body.
    const headers = { Authorization: 'Bearer header.payload.signature' };
    for (const method of ['GET', 'DELETE']) {
      const response = await baseApp.request('/tenants/tenant-1/organizations/org-1/mcp', { method, headers });
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
  });

  it('lists the attachment tools with scope, annotations and a strict input schema', async () => {
    const res = await handle(['attachment:read'], { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const { tools } = (res?.result ?? {}) as { tools: McpToolDescriptor[] };
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['listAttachments', 'getAttachment', 'updateAttachment', 'batchDeleteAttachments']));
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    const properties = (name: string) => Object.keys((byName[name].inputSchema as { properties: object }).properties);
    expect(byName.updateAttachment._meta.scope).toBe('attachment:write');
    expect(byName.updateAttachment.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true });
    expect(byName.updateAttachment.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
    expect(properties('updateAttachment')).toEqual(expect.arrayContaining(['attachmentId', 'ops']));
    expect(properties('updateAttachment')).not.toContain('stx');
    expect(tools.find((tool) => tool.name === 'listAttachments')?.annotations.readOnlyHint).toBe(true);
    expect(tools.find((tool) => tool.name === 'batchDeleteAttachments')?.annotations.destructiveHint).toBe(true);
  });

  it('refuses a call outside the token scopes with the scope to step up to', async () => {
    await expect(
      handle(['attachment:read'], {
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'updateAttachment', arguments: { attachmentId: 'x' } },
      }),
    ).rejects.toMatchObject(new InsufficientScopeError('attachment:write', 6));
  });

  // A product in `switchedOffProductTypes` is out of reach for every token and system role.
  it('serves no tool of a product that is switched off, and its routes answer 404 ahead of their guards', async () => {
    const switchedOff = appConfig.switchedOffProductTypes;
    appConfig.switchedOffProductTypes = ['attachment'];
    try {
      const list = await handle(null, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const { tools } = (list?.result ?? {}) as { tools: McpToolDescriptor[] };
      expect(tools.map(({ name }) => name)).not.toContain('listAttachments');

      const call = await handle(null, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'listAttachments' } });
      expect(call?.error).toMatchObject({ code: -32602, message: 'Unknown tool: listAttachments' });

      // Switched on, the same request without a session answers 401: a 404 shows no guard ran.
      const response = await baseApp.request('/tenants/tenant-1/organizations/org-1/attachments');
      expect(response.status).toBe(404);
    } finally {
      appConfig.switchedOffProductTypes = switchedOff;
    }
  });

  it('answers ping with an empty result', async () => {
    const res = await handle(null, { jsonrpc: '2.0', id: 3, method: 'ping' });
    expect(res?.result).toEqual({});
  });

  it('returns no response for notifications', async () => {
    const res = await handle(null, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res).toBeNull();
  });

  it('errors on unknown method (method not found)', async () => {
    const res = await handle(null, { jsonrpc: '2.0', id: 4, method: 'does/not-exist' });
    expect(res?.error?.code).toBe(-32601);
  });

  describe('a failing tool', () => {
    const failRoutes = createXRoutes(['things'], {
      brokenQueryTool: xRoute({
        method: 'get',
        path: '/broken',
        xGuard: [publicGuard],
        xMcpTool: { entity: 'attachment' },
        summary: 'Broken query',
        responses: { 200: json('ok', z.any()) },
      }),
      missingThingTool: xRoute({
        method: 'get',
        path: '/missing',
        xGuard: [publicGuard],
        xMcpTool: { entity: 'attachment' },
        summary: 'Missing thing',
        responses: { 200: json('ok', z.any()), ...errors(404) },
      }),
      numberedThingTool: xRoute({
        method: 'get',
        path: '/numbered',
        xGuard: [publicGuard],
        xMcpTool: { entity: 'attachment' },
        summary: 'Numbered thing',
        request: { query: z.object({ number: z.coerce.number() }) },
        responses: { 200: json('ok', z.any()) },
      }),
    });
    const failing = new OpenAPIHono<Env>({ defaultHook });
    failing.openapi(failRoutes.brokenQueryTool, async (ctx) =>
      ctx.json(await baseDb.execute(sql`select * from mcp_missing_table where token = ${'param-secret-value'}`), 200),
    );
    failing.openapi(failRoutes.missingThingTool, () => {
      throw new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
    });
    failing.openapi(failRoutes.numberedThingTool, (ctx) => ctx.json(ctx.req.valid('query'), 200));
    const app = createBaseApp();
    app.route('/:tenantId/:organizationId/things', failing);
    const failingTools = buildMcpTools(app);

    const call = (name: string, args = {}) =>
      answerMcpMessage(contextWith(null), { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } }, failingTools);

    it('answers an argument the route refuses as a result the model can act on', async () => {
      const refused = await call('numberedThingTool', { number: 'seven' });
      expect(refused?.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('number: ') }] });
      expect((await call('numberedThingTool', { number: '7' }))?.result).toMatchObject({ structuredContent: { number: 7 } });
    });

    it('must not leak SQL or query parameters to the model via a failing query', async () => {
      const res = await call('brokenQueryTool');
      expect(res?.result).toEqual({ content: [{ type: 'text', text: 'server_error: Internal server error' }], isError: true });
      expect(JSON.stringify(res)).not.toMatch(/select|mcp_missing_table|param-secret-value/i);
    });

    it('answers a domain failure with its type and message (positive control)', async () => {
      const { message } = new AppError(404, 'not_found', 'warn', { entityType: 'attachment' });
      expect(message).not.toBe('');

      const res = await call('missingThingTool');
      expect(res?.result).toEqual({ content: [{ type: 'text', text: `not_found: ${message}` }], isError: true });
    });
  });

  it('errors when calling a tool that is not registered', async () => {
    const res = await handle(null, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'missing_tool', arguments: {} },
    });
    expect(res?.error?.code).toBe(-32602);
  });
});
