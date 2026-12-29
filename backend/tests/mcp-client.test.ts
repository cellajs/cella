// review:unreviewed

import { Client, type ClientOptions, InsufficientScopeError, StreamableHTTPClientTransport, type Tool } from '@modelcontextprotocol/client';
import { nanoid } from 'nanoid';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resourceUri } from '#/modules/oauth-server/resources';
import { adminRole } from './fixtures';
import { createTestOrganization } from './helpers';
import { insertAttachmentIn, seedAttachmentHome } from './hierarchy-helpers';
import { clientCredentialsToken, serviceAccountWithKey, startTestOauthServer, type TestOauthServer } from './oauth-helpers';
import { clearSecurityTestData, createFactorOrgUser } from './security/helpers';

const families: [revision: string, options: ClientOptions][] = [
  ['2025-11-25', {}],
  ['2026-07-28', { versionNegotiation: { mode: { pin: '2026-07-28' } } }],
];

/** The official client states what the protocol is: it parses every response and checks each tool result against the tool's output schema. */
describe.each(families)('MCP endpoint through the official client on revision %s', (revision, options) => {
  let as: TestOauthServer;
  let client: Client;
  /** A valid value for each argument a read tool requires. */
  let requiredValues: Record<string, unknown>;

  beforeAll(async () => {
    as = await startTestOauthServer();
    const { apiApp } = await import('#/routes');
    const org = await createTestOrganization();
    const admin = await createFactorOrgUser(org.id, `admin-${nanoid(8)}`, adminRole);
    const attachmentId = generateId();
    await insertAttachmentIn(await seedAttachmentHome(org, admin.id), { id: attachmentId, createdBy: admin.id });
    requiredValues = { attachmentId };

    const account = await serviceAccountWithKey(org, admin.sessionCookie);
    const resource = resourceUri({ type: 'mcp', organizationId: org.id });
    const token = await clientCredentialsToken(as.issuer, account, { scope: 'attachment:read', resource });
    client = new Client({ name: 'endpoint-test', version: '1.0.0' }, options);
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost/organizations/${org.id}/mcp`), {
        fetch: async (input, init) => await apiApp.fetch(new Request(input, init)),
        requestInit: { headers: { Authorization: `Bearer ${token.body.access_token}` } },
      }),
    );
  });
  afterAll(async () => {
    await client.close();
    await as.close();
    await clearSecurityTestData();
  });

  const smallestArguments = ({ name, inputSchema }: Tool) =>
    Object.fromEntries(
      (inputSchema.required ?? []).map((argument) => {
        if (!(argument in requiredValues)) throw new Error(`${name} requires ${argument}: add a valid value to requiredValues`);
        return [argument, requiredValues[argument]];
      }),
    );

  it('connects on that revision, and every read tool returns what its output schema states', async () => {
    expect(client.getNegotiatedProtocolVersion()).toBe(revision);
    expect(client.getInstructions()).toContain('organization');

    const { tools } = await client.listTools();
    // A read tool of another product takes a scope this token lacks
    const readTools = tools.filter(({ annotations, _meta }) => annotations?.readOnlyHint && _meta?.scope === 'attachment:read');
    expect(readTools.map(({ name }) => name)).toEqual(expect.arrayContaining(['listAttachments', 'getAttachment']));
    for (const tool of readTools) {
      const result = await client.callTool({ name: tool.name, arguments: smallestArguments(tool) });
      expect(result.isError, `${tool.name}: ${JSON.stringify(result.content)}`).toBeFalsy();
    }
  });

  it('takes the scope challenge of a write with a read token', async () => {
    const write = client.callTool({ name: 'updateAttachment', arguments: { ...requiredValues, ops: { name: 'x' } } });
    const error = await write.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(InsufficientScopeError);
    expect(error).toMatchObject({ requiredScope: 'attachment:write' });
  });
});
