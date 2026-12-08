import '#/lib/tracing';
import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { setupGracefulShutdown } from 'shared/service/worker-lifecycle';
import { env } from '#/env';
import { baseLog } from '#/lib/pino';
import { otel } from '#/lib/tracing';
// Composition root: registers every backend module. This worker serves only the mcp routes; tool calls run through
// the module routes `#/routes` mounts.
import '#/modules.app';
import { mcpHandlers } from '#/modules/mcp/mcp-handlers';
import { mcpMountPath } from '#/modules/mcp/mcp-routes';
import { createBaseApp } from '#/server';

let server: ServerType | undefined;

/**
 * The MCP face as its own process: the tool endpoint and its protected-resource metadata, behind tokens from the
 * authorization server. Under singleVM the API process calls this with the mcp port and `inProcess`: telemetry, the
 * wait for the API and the shutdown handler are its own, and its cleanup calls `shutdownMcpWorker`.
 */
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

  // An app of its own: folded into the API process, the API's app takes no routes once it has answered a request.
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
