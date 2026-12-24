// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { releaseHeader } from 'shared/release-header';
import { describe, expect, it } from 'vitest';
import type { Env } from '#/core/context';
import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { env } from '#/env';
import { publicGuard } from '#/middlewares/guard';
import { createBaseApp } from '#/server';
import { defaultHook } from '#/utils/default-hook';

const echoRoutes = createXRoutes(['echo'], {
  echoName: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    summary: 'Echo a name',
    request: { body: jsonBody(z.object({ name: z.string().max(20) })) },
    responses: { 200: json('Echoed', z.object({ name: z.string() })) },
  }),
});

const echo = new OpenAPIHono<Env>({ defaultHook });
echo.openapi(echoRoutes.echoName, (ctx) => ctx.json(ctx.req.valid('json'), 200));

const app = createBaseApp();
app.route('/echo', echo);

const otherRelease = { [releaseHeader]: 'another-release' };
const ownRelease = { [releaseHeader]: env.RELEASE_SHA };

const post = (body: unknown, headers: Record<string, string> = {}) =>
  app.request('/echo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: appConfig.frontendUrl, ...headers },
    body: JSON.stringify(body),
  });

const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers: { Origin: appConfig.frontendUrl, ...headers } });

describe('release header', () => {
  it('returns update_required for an unreadable body from a page on another release', async () => {
    const res = await post({ name: 42 }, otherRelease);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: 'update_required', field: 'name' });
  });

  it("returns a form error for an unreadable body that carries no release or the API's own", async () => {
    for (const headers of [{}, ownRelease]) {
      const res = await post({ name: 42 }, headers);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ type: expect.stringMatching(/^form\./) });
    }
  });

  it('returns update_required for an unknown path from another release, and route_not_found for any other request', async () => {
    const fromOther = await get('/nowhere', otherRelease);
    expect(fromOther.status).toBe(400);
    expect(await fromOther.json()).toMatchObject({ type: 'update_required' });

    const fromNone = await get('/nowhere');
    expect(fromNone.status).toBe(404);
    expect(await fromNone.json()).toMatchObject({ type: 'route_not_found' });
  });

  it("states the API's release on a 200, a 400 and a 404", async () => {
    const responses = await Promise.all([post({ name: 'Ada' }), post({ name: 42 }), get('/nowhere')]);
    expect(responses.map((res) => res.status)).toEqual([200, 400, 404]);
    for (const res of responses) expect(res.headers.get(releaseHeader)).toBe(env.RELEASE_SHA);
  });
});
