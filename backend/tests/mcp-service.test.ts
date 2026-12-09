import { getMcpProtectedResourceMetadata } from 'sdk';
import { appConfig } from 'shared';
import { setupGracefulShutdown } from 'shared/service/service-lifecycle';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { otel } from '#/lib/tracing';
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
vi.mock('shared/service/service-lifecycle', () => ({ setupGracefulShutdown: vi.fn() }));
// The service starts telemetry; a test exports none.
vi.mock('#/lib/tracing', async (importOriginal) => {
  const { otel } = await importOriginal<typeof import('#/lib/tracing')>();
  return {
    otel: { ...otel, start: vi.fn(), verifyConnection: vi.fn(async () => {}), shutdown: vi.fn(async () => {}) },
  };
});

/** Hono takes no routes after its first request: under `singleVM` the MCP service serves an app of its own. */
describe('MCP service folded into the API process', () => {
  afterAll(async () => (await import('#/modules/mcp/mcp-service')).stopMcpService());

  it('serves the MCP routes after the API has answered a request', async () => {
    const { baseApp } = await import('#/routes');
    await baseApp.request('/health', { headers: defaultHeaders });

    const { startMcpService } = await import('#/modules/mcp/mcp-service');
    await startMcpService({ port: appConfig.services.mcp.port, inProcess: true });
    // The API process owns telemetry and shutdown: a service shutdown handler would exit the process mid-cleanup.
    expect(otel.start).not.toHaveBeenCalled();
    expect(setupGracefulShutdown).not.toHaveBeenCalled();

    const org = await createTestOrganization();
    const call = sdk(createTestClient({ fetch: service.fetch as Fetch }));
    const { data, response } = await call(getMcpProtectedResourceMetadata, {
      path: { tenantId: org.tenantId, organizationId: org.id },
      headers: defaultHeaders,
    });
    expect(response.status).toBe(200);
    expect(data).toMatchObject({ resource: resourceUri({ face: 'mcp', tenantId: org.tenantId, organizationId: org.id }) });
  });
});
