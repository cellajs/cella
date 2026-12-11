// review status:unreviewed

import '#/lib/tracing';
import { type ServerType, serve } from '@hono/node-server';
import { appConfig } from 'shared';
import { listenHost } from 'shared/service/listen-host';
import { baseLog } from '#/lib/pino';
// Registers every backend module: tool calls run through the module routes `#/routes` mounts.
import '#/modules.app';
import { mcpHandlers } from '#/modules/mcp/mcp-handlers';
import { mcpMountPath } from '#/modules/mcp/mcp-routes';
import { createBaseApp } from '#/server';

let server: ServerType | undefined;

/** Starts the MCP service's listener, in its own process or in the API process under `singleVM`. */
export async function startMcpService(): Promise<void> {
  const { port } = appConfig.services.mcp;
  // A separate app: inside the API process, the API's app takes no routes once it has answered a request.
  const app = createBaseApp();
  app.route(mcpMountPath, mcpHandlers);

  server = serve({ fetch: app.fetch, hostname: listenHost(), port }, () => {
    baseLog.info(`MCP service listening on port ${port}`);
  });
}

/** Closes the MCP listener: its own process's shutdown, and the API's cleanup under `singleVM`. */
export function stopMcpService(): void {
  server?.close();
}
