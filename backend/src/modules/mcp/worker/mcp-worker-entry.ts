import '#/lib/tracing';
import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { setupGracefulShutdown } from 'shared/service/worker-lifecycle';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';
import { otel } from '#/lib/tracing';
// Registers every backend module: tool calls run through the module routes `#/routes` mounts.
import '#/modules.app';
import { mcpHandlers } from '#/modules/mcp/mcp-handlers';
import { mcpMountPath } from '#/modules/mcp/mcp-routes';
import { createBaseApp } from '#/server';

let server: ServerType | undefined;

/** Starts the MCP service in its own process, or in the API process under `singleVM` (`inProcess`). */
export async function startMcpWorker(options: { port?: number; inProcess?: boolean } = {}): Promise<void> {
  const port = options.port ?? appConfig.services.mcp.port;
  if (appConfig.services.mcp.enabled === false) {
    baseLog.info('MCP server disabled by appConfig');
    return;
  }

  if (!options.inProcess) {
    otel.start();
    otel.verifyConnection();
    // Wait for the API to be ready (it owns migrations)
    if (env.NODE_ENV === 'development') await waitForBackend();
  }

  // A separate app: inside the API process, the API's app takes no routes once it has answered a request.
  const app = createBaseApp();
  app.route(mcpMountPath, mcpHandlers);

  server = serve({ fetch: app.fetch, hostname: listenHost(), port }, () => {
    baseLog.info(`MCP service listening on port ${port}`);
  });

  if (!options.inProcess) {
    setupGracefulShutdown({
      name: 'mcp-worker',
      cleanup: async () => {
        shutdownMcpWorker();
        await otel.shutdown();
      },
      flush: otel.forceFlush,
      log: (msg) => baseLog.info(msg),
    });
  }
}

/** Closes the MCP listener: its own process's shutdown, and the API's cleanup under `singleVM`. */
export function shutdownMcpWorker(): void {
  server?.close();
}
