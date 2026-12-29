// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { getMcpProtectedResourceMetadata, listAttachments, receiveMcpMessage } from 'sdk';
import { appConfig } from 'shared';
import type { TestEntityHierarchyPlan } from 'shared/testing/test-entity-hierarchy';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import type { JsonRpcResponse } from '#/modules/mcp/mcp-schema';
import { mcpInitialScope, resourceUri } from '#/modules/oauth-server/resources';
import { adminRole, defaultHeaders } from './fixtures';
import { createTestOrganization, maintenanceDb } from './helpers';
import { insertAttachmentIn, seedAttachmentHome } from './hierarchy-helpers';
import {
  authorizationCodeToken,
  bearerHeaders,
  clientCredentialsToken,
  installApp,
  registerApp,
  serviceAccountWithKey,
  startTestOauthServer,
  type TestOauthServer,
} from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';

interface Rpc extends JsonRpcResponse {
  result?: Record<string, unknown>;
}
interface ToolResult extends Record<string, unknown> {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const charged = vi.hoisted(() => new Map<string, number>());
vi.mock('#/middlewares/rate-limiter/core', () => ({
  rateLimiter: (mode: string, key: string) =>
    Object.assign(
      async (_ctx: unknown, next: () => Promise<void>) => {
        charged.set(key, (charged.get(key) ?? 0) + 1);
        await next();
      },
      { keyPrefix: `${key}_${mode}`, buckets: [] },
    ),
}));

const redirectUri = 'http://localhost:9999/callback';

const clientId = 'test-portfolio';

describe('MCP on the substrate (Phase E)', async () => {
  const call = await createAppClient();
  let as: TestOauthServer;
  let rpcId = 0;

  beforeAll(async () => {
    as = await startTestOauthServer();
  });
  afterAll(async () => await as.close());
  afterEach(async () => await clearSecurityTestData());

  /** An organization, its admin, and `plan`: the channels down to an attachment's home. */
  async function orgWithAdmin() {
    const org = await createTestOrganization();
    const user = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
    const plan = await seedAttachmentHome(org, user.id);
    return { org, user, plan, headers: { ...defaultHeaders, Cookie: user.sessionCookie } };
  }

  /** Inserts an attachment row: a machine uploads no files, and the rows its tools touch come from users. */
  async function insertAttachment(ctx: { plan: TestEntityHierarchyPlan }, name: string, createdBy: string) {
    const id = generateId();
    await insertAttachmentIn(ctx.plan, { id, name, createdBy });
    return id;
  }

  async function serviceToken(scope: string) {
    const ctx = await orgWithAdmin();
    const client = await serviceAccountWithKey(ctx.org, ctx.user.sessionCookie);
    const resource = resourceUri({ type: 'mcp', organizationId: ctx.org.id });
    const { status, body } = await clientCredentialsToken(as.issuer, client, { scope, resource });
    expect(status).toBe(200);
    return { ...ctx, accountId: client.clientId, jwt: String(body.access_token), resource };
  }

  async function userToken(scope: string, ctx?: Awaited<ReturnType<typeof orgWithAdmin>>) {
    const owner = ctx ?? (await orgWithAdmin());
    await registerApp({ id: clientId, name: 'Portfolio', redirectUris: [redirectUri] });
    await installApp(owner.org, owner.user.sessionCookie, clientId);

    const resource = resourceUri({ type: 'mcp', organizationId: owner.org.id });
    const result = await authorizationCodeToken(as.issuer, {
      clientId: clientId,
      redirectUri: redirectUri,
      scope,
      resource,
      sessionCookie: owner.user.sessionCookie,
    });
    expect(result.status).toBe(200);
    return { ...owner, jwt: String(result.body.access_token), consent: result.consent, resource };
  }

  async function rpc(ctx: { org: { id: string }; jwt?: string }, method: string, params?: unknown) {
    const id = ++rpcId;
    const { response, data, error } = await call(receiveMcpMessage, {
      path: { organizationId: ctx.org.id },
      body: { jsonrpc: '2.0', id, method, params },
      headers: { ...(ctx.jwt ? bearerHeaders(ctx.jwt) : { 'Content-Type': 'application/json' }), 'MCP-Protocol-Version': '2025-11-25' },
    });
    // Non-2xx bodies land in `error`; a 403 still carries a JSON-RPC body.
    return { response, rpc: (data ?? error) as Rpc };
  }

  const toolCall = (ctx: Parameters<typeof rpc>[0], name: string, args: unknown) => rpc(ctx, 'tools/call', { name, arguments: args });
  const toolResult = (reply: { rpc: Rpc }) => reply.rpc.result as ToolResult;

  it('publishes protected resource metadata and must name only read scopes in it and in the challenge, so a client starts minimal', async () => {
    const { org } = await orgWithAdmin();
    const metadata = await call(getMcpProtectedResourceMetadata, {
      path: { organizationId: org.id },
      headers: defaultHeaders,
    });
    expect(metadata.response.status).toBe(200);
    const resource = resourceUri({ type: 'mcp', organizationId: org.id });
    expect(metadata.data).toMatchObject({
      resource,
      resource_name: expect.any(String),
      authorization_servers: [appConfig.oauthUrl],
      scopes_supported: mcpInitialScope.split(' '),
    });

    const visitor = await rpc({ org }, 'initialize');
    expect(visitor.response.status).toBe(401);
    expect(visitor.response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resource}/.well-known/oauth-protected-resource", scope="${mcpInitialScope}"`,
    );
  });

  it('showcase 1: a read token lists and reads attachments, and is stepped up on a write', async () => {
    const ctx = await serviceToken('attachment:read');
    const init = await rpc(ctx, 'initialize', { protocolVersion: '2025-11-25' });
    expect(init.rpc.result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} } });

    const list = await rpc(ctx, 'tools/list');
    const tools = (list.rpc.result as { tools: { name: string; _meta: { scope: string } }[] }).tools;
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['listAttachments', 'getAttachment', 'updateAttachment', 'batchDeleteAttachments']),
    );

    // An integer query param takes a number; the call writes it into the query string.
    const read = await toolCall(ctx, 'listAttachments', { maxPageSize: 5 });
    expect(read.response.status).toBe(200);
    expect(toolResult(read).structuredContent).toMatchObject({ results: [], totalSize: 0 });

    const write = await toolCall(ctx, 'updateAttachment', { attachmentId: '00000000-0000-4000-8000-000000000000', ops: { name: 'x' } });
    expect(write.response.status).toBe(403);
    expect(write.response.headers.get('www-authenticate')).toMatch(/^Bearer error="insufficient_scope", .*scope="attachment:write"/);
    // An application's own code: MCP reserves -32000 to -32099 and gave -32002 the meaning "resource not found".
    expect(write.rpc.error).toMatchObject({ code: -31403, message: 'insufficient_scope', data: { scope: 'attachment:write' } });
  });

  it('serves revision 2026-07-28 to a request whose headers and body agree, and rejects others with the code an MCP client acts on', async () => {
    const ctx = await serviceToken('attachment:read');
    const send = async (headers: Record<string, string>, body: unknown) => {
      const sent = await call(receiveMcpMessage, {
        path: { organizationId: ctx.org.id },
        body,
        headers: { ...bearerHeaders(ctx.jwt), 'MCP-Protocol-Version': '2026-07-28', ...headers },
      });
      return { status: sent.response.status, rpc: (sent.data ?? sent.error) as Rpc };
    };
    const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    const request = (method: string, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params: { _meta, ...params } });
    const read = request('tools/call', { name: 'listAttachments' });
    const base64 = (name: string) => `=?base64?${Buffer.from(name).toString('base64')}?=`;

    for (const name of ['listAttachments', base64('listAttachments')]) {
      const served = await send({ 'Mcp-Method': 'tools/call', 'Mcp-Name': name }, read);
      expect(served).toMatchObject({ status: 200, rpc: { result: { resultType: 'complete', structuredContent: { totalSize: 0 } } } });
    }

    const list = { 'Mcp-Method': 'tools/list' };
    const rejections: [headers: Record<string, string>, body: unknown, status: number, code: number][] = [
      [{ ...list, 'MCP-Protocol-Version': '2099-01-01' }, request('tools/list'), 400, -32022],
      [list, request('tools/list', { _meta: undefined }), 400, -32602],
      [list, request('tools/list', { _meta: { ..._meta, 'io.modelcontextprotocol/clientCapabilities': undefined } }), 400, -32602],
      [list, request('tools/list', { _meta: { ..._meta, 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } }), 400, -32020],
      // A gateway routes on the headers: on a mismatch it would let through another method or tool than the one that runs.
      [{}, request('tools/list'), 400, -32020],
      [{ ...list, 'MCP-Protocol-Version': '2025-11-25' }, request('tools/list'), 400, -32020],
      [list, read, 400, -32020],
      [{ 'Mcp-Method': 'tools/call' }, read, 400, -32020],
      [{ 'Mcp-Method': 'tools/call', 'Mcp-Name': base64('getAttachment') }, read, 400, -32020],
      [{ 'Mcp-Method': 'initialize' }, request('initialize'), 404, -32601],
      // One message for each POST: no revision this server implements has batches.
      [list, [request('tools/list')], 400, -32600],
    ];
    for (const [headers, body, status, code] of rejections) {
      expect(await send(headers, body), JSON.stringify([headers, body])).toMatchObject({ status, rpc: { error: { code } } });
    }
    // Only `initialize` may omit the version header: no revision served here has a client that sends none after it.
    const unversioned = await call(receiveMcpMessage, {
      path: { organizationId: ctx.org.id },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      headers: bearerHeaders(ctx.jwt),
    });
    expect(unversioned.response.status).toBe(400);
    expect(unversioned.error).toMatchObject({ error: { code: -32020 } });
    const unknown = await send({ 'MCP-Protocol-Version': '2025-03-26' }, request('tools/list'));
    expect(unknown.rpc.error?.data).toEqual({ supported: ['2026-07-28', '2025-11-25', '2025-06-18'], requested: '2025-03-26' });
  });

  // Attack: a token issued for one endpoint is presented at the other, also with a header named like the in-process mark.
  it('must not take an MCP token on a REST route, nor an API token on the MCP endpoint', async () => {
    const ctx = await orgWithAdmin();
    const client = await serviceAccountWithKey(ctx.org, ctx.user.sessionCookie);
    const tokenFor = async (type: 'api' | 'mcp') => {
      const resource = resourceUri({ type, organizationId: ctx.org.id });
      const { body } = await clientCredentialsToken(as.issuer, client, { scope: 'attachment:read', resource });
      return String(body.access_token);
    };
    const api = await tokenFor('api');
    const mcp = await tokenFor('mcp');
    const readOverRest = (headers: Record<string, string>) => call(listAttachments, { path: { organizationId: ctx.org.id }, headers });

    // Positive controls: the API token on the route, and the MCP token on the tool that runs the same route in process.
    expect((await readOverRest(bearerHeaders(api))).response.status).toBe(200);
    const viaTool = await toolCall({ org: ctx.org, jwt: mcp }, 'listAttachments', {});
    expect(toolResult(viaTool).structuredContent).toMatchObject({ results: [] });

    for (const headers of [bearerHeaders(mcp), { ...bearerHeaders(mcp), mcpToolCall: 'true' }]) {
      const read = await readOverRest(headers);
      expect(read.response.status).toBe(401);
      expect(read.error?.reason).toBe('invalid_token');
    }
    expect((await rpc({ org: ctx.org, jwt: api }, 'tools/list')).response.status).toBe(401);
  });

  it('rejects a page on another origin', async () => {
    const ctx = await serviceToken('attachment:read');
    const send = (origin: string) =>
      call(receiveMcpMessage, {
        path: { organizationId: ctx.org.id },
        body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        headers: { ...bearerHeaders(ctx.jwt), 'MCP-Protocol-Version': '2025-06-18', Origin: origin },
      });

    // DNS rebinding: a page on another origin that reached the endpoint with a token still gets nothing.
    expect((await send('https://evil.example')).response.status).toBe(403);
    expect((await send(new URL(appConfig.frontendUrl).origin)).response.status).toBe(200);
  });

  it('counts a tool call once against the burst limit, at the route it runs', async () => {
    const ctx = await serviceToken('attachment:read');
    charged.clear();

    expect((await rpc(ctx, 'tools/list')).response.status).toBe(200);
    expect(Object.fromEntries(charged)).toEqual({ mcpRequest: 1 });

    // The route charges what a REST request is charged: the burst once, plus its own limiters.
    expect((await toolCall(ctx, 'listAttachments', {})).response.status).toBe(200);
    expect(Object.fromEntries(charged)).toEqual({ mcpRequest: 2, machineBurst: 1, read: 1 });
  });

  it('showcase 3: a service account reads, renames and deletes through the same tools', async () => {
    const ctx = await serviceToken('attachment:write');
    const id = await insertAttachment(ctx, 'Build log', ctx.accountId);
    // Provenance is read from the table: the wire shape hydrates users only.
    const provenance = async () => (await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, id)))[0];

    // `write` implies `read` (D2).
    const read = await toolCall(ctx, 'getAttachment', { attachmentId: id });
    expect(toolResult(read).structuredContent).toMatchObject({ id, name: 'Build log' });

    const renamed = await toolCall(ctx, 'updateAttachment', { attachmentId: id, ops: { name: 'Build log (main)' } });
    expect(toolResult(renamed).structuredContent).toMatchObject({ name: 'Build log (main)' });
    expect((await provenance()).updatedBy).toBe(ctx.accountId);

    const deleted = await toolCall(ctx, 'batchDeleteAttachments', { ids: [id] });
    expect(toolResult(deleted).structuredContent).toMatchObject({ rejectedIds: [] });
    const row = await provenance();
    expect(row.deletedAt).not.toBeNull();
    expect(row.deletedBy).toBe(ctx.accountId);
  });

  it('showcase 2: a person consents to a registered app, is rejected a rename, steps up and renames as themselves', async () => {
    const reader = await userToken('attachment:read');
    expect(reader.consent).toMatchObject({ client: { id: clientId, kind: 'registered' }, scopes: ['attachment:read'], rejection: null });

    const seed = await serviceToken('attachment:write');
    const thesisId = await insertAttachment(seed, 'Thesis', seed.user.id);

    // The reader is in another tenant: the token's audience rejects this organization outright.
    const wrongTenant = await toolCall({ org: seed.org, jwt: reader.jwt }, 'listAttachments', {});
    expect(wrongTenant.response.status).toBe(401);

    const list = await toolCall(reader, 'listAttachments', {});
    expect(list.response.status).toBe(200);

    const rejected = await toolCall(reader, 'updateAttachment', { attachmentId: thesisId, ops: { name: 'Thesis v2' } });
    expect(rejected.response.status).toBe(403);
    expect(rejected.response.headers.get('www-authenticate')).toContain('scope="attachment:write"');

    // Step up: the same person consents again with the write scope; the grant widens, the write lands as them.
    const writer = await userToken('attachment:read attachment:write', reader);
    const moved = await toolCall({ org: seed.org, jwt: seed.jwt }, 'getAttachment', { attachmentId: thesisId });
    expect(moved.response.status).toBe(200);
    const draftId = await insertAttachment(writer, 'Draft', writer.user.id);
    const renamed = await toolCall(writer, 'updateAttachment', { attachmentId: draftId, ops: { name: 'Draft v2' } });
    expect(renamed.response.status).toBe(200);
    expect(toolResult(renamed).structuredContent).toMatchObject({ name: 'Draft v2' });
    const [row] = await maintenanceDb.select().from(attachmentsTable).where(eq(attachmentsTable.id, draftId));
    expect(row.updatedBy).toBe(writer.user.id);
  });
});
