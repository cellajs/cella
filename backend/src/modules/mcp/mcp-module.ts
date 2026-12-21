// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { mcpHandlers } from '#/modules/mcp/mcp-handlers';
import { mcpMountPath } from '#/modules/mcp/mcp-routes';

defineBackendModule({
  name: 'mcp',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Model Context Protocol (MCP) endpoint exposing the server-side tool registry to external AI clients.
    The module provides tool definitions without a built-in LLM transport or agent, allowing applications to build AI
    features on top of the same registry.`,
  routes: [{ path: mcpMountPath, app: mcpHandlers }],
});
