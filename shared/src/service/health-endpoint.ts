// review:unreviewed

import process from 'node:process';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { type HealthComponent, type HealthResponse, type HealthStatus, worstStatus } from '../health-status.ts';
import { releaseHeader } from '../release-header.ts';

/** A service's components by name, its own process included. */
type HealthComponents = Record<string, HealthComponent>;

interface HealthEndpointOptions {
  /** Release identifier, sent as `X-App-Version` and in the full response. */
  version: string;
  components: () => Promise<HealthComponents> | HealthComponents;
}

/**
 * Health endpoint serving 204, `?depth=full` JSON, and `X-App-Version` (used by load balancer and `wait-for-version`).
 * Full responses are public and return 503 with all components if any component is unhealthy.
 */
export const createHealthEndpoint = ({ version, components }: HealthEndpointOptions): Hono => {
  const app = new Hono();

  // Scoped to `/health` to leave the API's own secure headers untouched where it mounts this endpoint.
  app.use(
    '/health',
    secureHeaders({ referrerPolicy: 'strict-origin-when-cross-origin', strictTransportSecurity: 'max-age=31536000; includeSubDomains; preload' }),
  );

  app.get('/health', async (c) => {
    c.header(releaseHeader, version);
    c.header('Cache-Control', 'public, max-age=5');

    if (c.req.query('depth') !== 'full') return c.body(null, 204);

    const graded = await components();
    const status = Object.values(graded).reduce<HealthStatus>((worst, component) => worstStatus(worst, component.status), 'healthy');
    const body: HealthResponse = { status, uptime: Math.floor(process.uptime()), version, components: graded };
    return c.json(body, status === 'unhealthy' ? 503 : 200);
  });

  app.notFound((c) => c.body(null, 404));

  return app;
};
