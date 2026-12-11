// review status:unreviewed

import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { releaseHeader } from '../release-header.ts';

export type FullHealth = { httpStatus: 200 | 503; body: unknown };

interface HealthAppOptions {
  /** Release identifier, sent as `X-App-Version`. */
  version: string;
  full: () => Promise<FullHealth> | FullHealth;
}

/**
 * The load balancer and `wait-for-version` depend on the 204, the `?depth=full` JSON and the `X-App-Version` header.
 * Anyone may ask for the diagnostics: `full` answers statuses and reasons, never a count or a measurement of use.
 */
export const createHealthApp = ({ version, full }: HealthAppOptions): Hono => {
  const app = new Hono();

  // Scoped to `/health` to leave the API's own secure headers untouched where it mounts this app.
  app.use(
    '/health',
    secureHeaders({ referrerPolicy: 'strict-origin-when-cross-origin', strictTransportSecurity: 'max-age=31536000; includeSubDomains; preload' }),
  );

  app.get('/health', async (c) => {
    c.header(releaseHeader, version);
    c.header('Cache-Control', 'public, max-age=5');

    if (c.req.query('depth') !== 'full') return c.body(null, 204);

    const { httpStatus, body } = await full();
    return c.json(body, httpStatus);
  });

  app.notFound((c) => c.body(null, 404));

  return app;
};
