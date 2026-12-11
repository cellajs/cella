// review status:unreviewed

import { getMcpProtectedResourceMetadata } from 'sdk';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { resourceUri } from '#/modules/oauth-server/resources';
import { defaultHeaders } from './fixtures';
import { createTestOrganization } from './helpers';
import { createTestClient, sdk } from './test-client';

type Fetch = (request: Request) => Response | Promise<Response>;

const service = vi.hoisted(() => ({ fetch: undefined as Fetch | undefined }));

vi.mock('@hono/node-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@hono/node-server')>()),
  serve: vi.fn(({ fetch }: { fetch: Fetch }) => {
    service.fetch = fetch;
    return { close: () => {} };
  }),
}));

/** Hono takes no routes after its first request: under `singleVM` the MCP service serves an app of its own. */
describe('MCP service folded into the API process', () => {
  afterAll(async () => (await import('#/modules/mcp/mcp-service')).stopMcpService());

  it('serves the MCP routes after the API has answered a request', async () => {
    const { baseApp } = await import('#/routes');
    await baseApp.request('/health', { headers: defaultHeaders });

    const { startMcpService } = await import('#/modules/mcp/mcp-service');
    await startMcpService();

    const org = await createTestOrganization();
    const call = sdk(createTestClient({ fetch: service.fetch as Fetch }));
    const { data, response } = await call(getMcpProtectedResourceMetadata, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      headers: defaultHeaders,
    });
    expect(response.status).toBe(200);
    expect(data).toMatchObject({ resource: resourceUri({ type: 'mcp', tenantId: org.tenantId, organizationId: org.id }) });
  });
});
