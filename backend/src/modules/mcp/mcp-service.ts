// review:unreviewed

import '#/lib/tracing';
import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { closeServer } from 'shared/service/service-lifecycle';
import { baseLog } from '#/lib/pino';
// Registers every backend module: tool calls run through the module routes `#/routes` mounts.
import '#/modules.gen';
import { mcpHandlers } from '#/modules/mcp/mcp-handlers';
import { mcpMountPath } from '#/modules/mcp/mcp-routes';
import { createBaseApp } from '#/server';

let server: ServerType | undefined;

/** Starts the MCP service's listener, in its own process or in the API process under `singleVM`. */
export async function startMcpService(): Promise<void> {
  const { port } = appConfig.services.mcp;
  // Use a separate app because the API app cannot mount new routes after handling a request.
  const app = createBaseApp();
  app.route(mcpMountPath, mcpHandlers);

  server = serve({ fetch: app.fetch, hostname: listenHost(), port }, () => {
    baseLog.info(`MCP service listening on port ${port}`);
  });
}

/** Closes the MCP listener: its own process's shutdown, and the API's cleanup under `singleVM`. */
export function stopMcpService(): Promise<void> {
  return closeServer(server);
}
