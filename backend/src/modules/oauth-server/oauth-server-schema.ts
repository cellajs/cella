// review:unreviewed

import { z } from '@hono/zod-openapi';
import { schemaTags } from '#/core/openapi-helpers';
import { mockProtectedResourceResponse } from '#/modules/oauth-server/oauth-server-mocks';

/** RFC 9728 protected resource metadata: what a client reads to find the authorization server of a resource. */
export const protectedResourceSchema = z
  .object({
    resource: z.string(),
    resource_name: z.string(),
    authorization_servers: z.array(z.string()),
    scopes_supported: z.array(z.string()),
    bearer_methods_supported: z.array(z.string()),
    resource_documentation: z.string(),
  })
  .openapi('ProtectedResourceMetadata', {
    description:
      'OAuth protected resource metadata (RFC 9728) for this API or an MCP endpoint, listing token-issuing authorization servers and supported scopes. Discovered via the `WWW-Authenticate` header on 401 responses.',
    example: mockProtectedResourceResponse(),
    'x-tags': schemaTags('data', 'oauth-server', 'cella'),
  });
