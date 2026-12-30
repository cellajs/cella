// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { appConfig, isSwitchOn } from 'shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import { xMiddleware } from '#/core/x-middleware';
import { createXRoute, createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { appErrorHandler } from '#/lib/error-handler';
import { actorGuard, orgGuard, publicGuard, stepUpGuard, tenantGuard, tokenGuard, userGuard } from '#/middlewares/guard';
import { sharedErrorResponses } from '#/schemas';

const itemSchema = z.object({ id: z.string() });

describe('route helpers', () => {
  const routes = createXRoutes(['things', 'app'], {
    getThing: xRoute({
      method: 'get',
      path: '/{id}',
      xGuard: [publicGuard],
      summary: 'Get thing',
      description: 'Returns a thing.',
      request: { params: itemSchema },
      responses: { 200: json('Thing', itemSchema, { id: 'a' }) },
    }),
    createThing: xRoute({
      operationId: 'thingCreate',
      method: 'post',
      path: '/',
      xGuard: [publicGuard],
      summary: 'Create thing',
      description: 'Creates a thing.',
      request: { body: jsonBody(itemSchema) },
      responses: { 201: json('Created', itemSchema) },
    }),
  });

  it('gives a route its key as operationId and tags it with its module, ahead of the definition’s own keys', () => {
    const keys = Object.keys(routes.getThing).filter((key) => key !== 'security');
    expect(keys.slice(0, 3)).toEqual(['operationId', 'tags', 'method']);
    expect(routes.getThing).toMatchObject({ operationId: 'getThing', tags: ['things', 'app'] });
  });

  it('keeps an operationId the route sets', () => {
    expect(routes.createThing.operationId).toBe('thingCreate');
  });

  it('puts a route’s scope, or each scope of its list as an alternative, on the API key and the access token, never on the session', () => {
    type Config = Parameters<typeof createXRoute>[0];
    const scoped = (xScope: Config['xScope'], security?: Config['security']) =>
      createXRoute({
        operationId: 'scoped',
        method: 'get',
        path: '/organizations/{organizationId}/scoped',
        xGuard: [actorGuard],
        xScope,
        ...(security && { security }),
        tags: ['things'],
        summary: 'Scoped',
        responses: { 200: json('Thing', itemSchema) },
      });

    expect(scoped('organization:read')).toMatchObject({
      security: [{ cookieAuth: [] }, { apiKey: ['organization:read'] }, { oauth2: ['organization:read'] }],
    });
    expect(scoped(['organization:read', 'member:read'])).toMatchObject({
      security: [
        { cookieAuth: [] },
        { apiKey: ['organization:read'] },
        { apiKey: ['member:read'] },
        { oauth2: ['organization:read'] },
        { oauth2: ['member:read'] },
      ],
    });
    // An API key or access token reaches the route: without a scope, any key would pass.
    expect(() => scoped(undefined)).toThrow(
      /scoped \(get \/organizations\/\{organizationId\}\/scoped\): an API key or access token reaches it, but it declares no scope/,
    );
    // The guard decides who reaches the route: a `security` that lists the session alone still lets an API key or access token in.
    expect(() => scoped(undefined, [{ cookieAuth: [] }])).toThrow(/an API key or access token reaches it, but it declares no scope/);
  });

  it('documents the error statuses the chain responds with beside the route’s own: validation for a request, the body limit and the media type gate for a body, the read limiter for a read', () => {
    expect(Object.keys(routes.getThing.responses)).toEqual(['200', '400', '429']);
    expect(routes.createThing.responses).toMatchObject({
      201: { description: 'Created' },
      400: sharedErrorResponses[400],
      413: sharedErrorResponses[413],
      415: sharedErrorResponses[415],
    });
  });

  it('builds a JSON response with its example only when given, and a required JSON body', () => {
    expect(json('Thing', itemSchema)).toEqual({ description: 'Thing', content: { 'application/json': { schema: itemSchema } } });
    expect(routes.getThing.responses[200].content['application/json']).toEqual({ schema: itemSchema, example: { id: 'a' } });
    expect(routes.createThing.request.body).toEqual({ required: true, content: { 'application/json': { schema: itemSchema } } });
  });

  it('documents what the guards, limiters and errors() declare, and nothing for a public route without a request', () => {
    const route = (xGuard: XMiddlewareHandler[], responses: Parameters<typeof createXRoute>[0]['responses']) =>
      createXRoute({
        operationId: 'single',
        method: 'delete',
        path: '/organizations/{organizationId}/single',
        xGuard,
        tags: ['things'],
        summary: 'Single',
        responses,
      });

    expect(Object.keys(route([publicGuard], { 204: { description: 'Done' } }).responses)).toEqual(['204']);
    expect(Object.keys(route([publicGuard], { 204: { description: 'Done' }, ...errors(404, 409) }).responses)).toEqual(['204', '404', '409']);
    expect(Object.keys(route([userGuard, tenantGuard, orgGuard], { 204: { description: 'Done' } }).responses)).toEqual(['204', '401', '403', '404']);
  });

  it('keeps the response a route declares for an error status, and adds the shared one for the others', () => {
    const forbidden = json('Rejected with a body of its own', z.object({ reason: z.string() }));
    const route = createXRoute({
      operationId: 'ownError',
      method: 'get',
      path: '/organizations/{organizationId}/own-error',
      xGuard: [userGuard, tenantGuard],
      tags: ['things'],
      summary: 'Own error',
      responses: { 204: { description: 'Done' }, 403: forbidden },
    });
    expect(route.responses[403]).toBe(forbidden);
    expect(route.responses[401]).toBe(sharedErrorResponses[401]);
  });

  it('rejects at boot errors() of a status the chain already responds with, identifying what returns it', () => {
    const route =
      (xGuard: XMiddlewareHandler[], responses: Parameters<typeof createXRoute>[0]['responses'], request?: { params: typeof itemSchema }) => () =>
        createXRoute({ operationId: 'twice', method: 'get', path: '/{id}', xGuard, tags: ['things'], summary: 'Twice', request, responses });

    expect(route([userGuard], { 204: { description: 'Done' }, ...errors(401) })).toThrow(
      /twice \(get \/\{id\}\): errors\(401\) repeats the 401 that userGuard responds with/,
    );
    expect(route([publicGuard], { 204: { description: 'Done' }, ...errors(400) }, { params: itemSchema })).toThrow(
      /that request validation responds with/,
    );

    expect(route([userGuard], { 204: { description: 'Done' }, ...errors(409) })).not.toThrow();
  });

  it('turns an error status the route does not document into a 500 that states the fix, in tests', async () => {
    const app = new OpenAPIHono<Env>();
    app.openapi(
      createXRoute({
        operationId: 'throwsUndocumented',
        method: 'get',
        path: '/undocumented/{kind}',
        xGuard: [publicGuard],
        tags: ['things'],
        summary: 'Throws',
        request: { params: z.object({ kind: z.enum(['documented', 'undocumented']) }) },
        responses: { 204: { description: 'Done' }, ...errors(409) },
      }),
      (ctx) => {
        throw new AppError(ctx.req.valid('param').kind === 'documented' ? 409 : 404, 'not_found', 'warn');
      },
    );
    app.onError(appErrorHandler);

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const undocumented = await app.request('/undocumented/undocumented');
    expect(undocumented.status).toBe(500);
    expect(await undocumented.json()).toMatchObject({
      type: 'server_error',
      detail: expect.stringMatching(/throwsUndocumented returned 404.*errors\(404\)/),
    });
    expect(spy).toHaveBeenCalledOnce();

    // Positive controls: a documented status, and validation's 400, which every route with a request documents.
    expect((await app.request('/undocumented/documented')).status).toBe(409);
    expect((await app.request('/undocumented/other')).status).toBe(400);
  });

  it('turns a 2xx JSON response with a member its schema does not declare into a 500 that identifies it, in tests', async () => {
    const rowSchema = z.object({ id: z.string(), tags: z.record(z.string(), z.unknown()), extra: z.object({}).catchall(z.unknown()) });
    const pageSchema = z.object({ results: z.array(z.union([rowSchema, z.object({ id: z.string(), deletedAt: z.string() })])) });
    const row = { id: 'a', tags: { any: 1 }, extra: { any: 2 } };
    const bodies = { declared: [row, { id: 'b', deletedAt: 'now' }], whole: [{ ...row, secretHash: 'x' }] };
    const app = new OpenAPIHono<Env>();
    app.openapi(
      createXRoute({
        operationId: 'returnsRows',
        method: 'get',
        path: '/rows/{kind}',
        xGuard: [publicGuard],
        tags: ['things'],
        summary: 'Rows',
        request: { params: z.object({ kind: z.enum(['declared', 'whole']) }) },
        responses: { 200: json('Rows', pageSchema) },
      }),
      // The cast stands in for a whole-row select, which type-checks with the column on it.
      (ctx) => ctx.json({ results: bodies[ctx.req.valid('param').kind] as z.infer<typeof pageSchema>['results'] }, 200),
    );
    app.onError(appErrorHandler);

    const whole = await app.request('/rows/whole');
    expect(whole.status).toBe(500);
    expect(await whole.json()).toMatchObject({ detail: expect.stringMatching(/returnsRows returned 200 with body\.results\[\]\.secretHash/) });
    // Positive control: a record, a catchall and a union option that lists every member.
    expect((await app.request('/rows/declared')).status).toBe(200);
  });

  it('rejects a route at boot whose guard or limiter reads what no guard before it sets, and identifies the route', () => {
    const guarded =
      (xGuard: XMiddlewareHandler[], path = '/organizations/{organizationId}', xRateLimiter: XMiddlewareHandler[] = []) =>
      () =>
        createXRoute({
          operationId: 'getOrg',
          method: 'get',
          path,
          xGuard,
          xRateLimiter,
          xScope: 'organization:read',
          tags: ['things'],
          summary: 'Get org',
          responses: { 204: { description: 'Done' } },
        });
    const tenantLimiter = xMiddleware({ functionName: 'tenantLimiter', type: 'x-rate-limiter', requires: ['tenant'] }, async (_ctx, next) => next());

    expect(guarded([userGuard, orgGuard, tenantGuard])).toThrow(/getOrg \(get \/organizations\/\{organizationId\}\): orgGuard reads the tenant/);
    expect(guarded([publicGuard, tenantGuard])).toThrow(/tenantGuard reads the actor/);
    expect(guarded([actorGuard, stepUpGuard])).toThrow(/stepUpGuard reads the session/);
    expect(guarded([userGuard], '/organizations/{organizationId}/orgs', [tenantLimiter])).toThrow(/tenantLimiter reads the tenant/);

    // Positive controls: the chains routes use.
    for (const chain of [
      [userGuard, tenantGuard, orgGuard, stepUpGuard],
      [actorGuard, tenantGuard, orgGuard],
      [tokenGuard, tenantGuard, orgGuard],
    ]) {
      expect(guarded(chain)).not.toThrow();
    }
    expect(guarded([userGuard, tenantGuard], '/organizations/{organizationId}/orgs', [tenantLimiter])).not.toThrow();
  });

  it('rejects at boot a chain whose first guard proves nobody, even on a route whose switch is off', () => {
    const provesNobody = xMiddleware({ functionName: 'signatureGuard', type: 'x-guard', security: [] }, async (_ctx, next) => next());
    const guarded = (xGuard: XMiddlewareHandler[]) => () =>
      createXRoute({
        operationId: 'listTasks',
        method: 'get',
        path: '/tasks',
        xEnabledBy: { service: 'mcp' },
        xGuard,
        tags: ['things'],
        summary: 'List tasks',
        responses: { 204: { description: 'Done' } },
      });

    expect(guarded([])).toThrow(/listTasks \(get \/tasks\): xGuard does not start with a guard that proves who acts/);
    expect(guarded([provesNobody])).toThrow(/xGuard does not start with a guard that proves who acts/);
    expect(guarded([provesNobody, userGuard])).toThrow(/xGuard does not start with a guard that proves who acts/);

    expect(guarded([publicGuard])).not.toThrow();
    expect(guarded([userGuard])).not.toThrow();
  });

  it('rejects a route whose config switch is off before its guards, and documents the switch as x-enabled-by', async () => {
    const guardRan = vi.fn();
    const guard = xMiddleware({ functionName: 'recordingGuard', type: 'x-guard' }, async (_ctx, next) => {
      guardRan();
      await next();
    });
    const route = createXRoute({
      operationId: 'switched',
      method: 'get',
      path: '/switched',
      xEnabledBy: { service: 'mcp' },
      xGuard: [publicGuard, guard],
      tags: ['things'],
      summary: 'Switched',
      responses: { 204: { description: 'Done' } },
    });
    expect(route).toMatchObject({ 'x-enabled-by': { service: 'mcp' } });
    expect(route).not.toHaveProperty('xEnabledBy');

    const app = new OpenAPIHono<Env>();
    app.openapi(route, (ctx) => ctx.body(null, 204));
    app.onError((error, ctx) => ctx.json({ status: error instanceof AppError ? error.status : 500 }));

    const enabled = appConfig.services.mcp.enabled;
    onTestFinished(() => {
      appConfig.services.mcp.enabled = enabled;
    });
    appConfig.services.mcp.enabled = false;
    expect(await (await app.request('/switched')).json()).toEqual({ status: 404 });
    expect(guardRan).not.toHaveBeenCalled();

    appConfig.services.mcp.enabled = true;
    expect((await app.request('/switched')).status).toBe(204);
    expect(guardRan).toHaveBeenCalledOnce();
  });

  it('rejects a route of a switched-off module that has a switch of its own', async () => {
    const [service, feature] = [appConfig.services.mcp, appConfig.has];
    const [serviceOn, featureOn] = [service.enabled, feature.linkCards];
    onTestFinished(() => {
      service.enabled = serviceOn;
      feature.linkCards = featureOn;
    });
    const { getThing } = createXRoutes(
      { tags: ['things'], xEnabledBy: { service: 'mcp' } },
      {
        getThing: xRoute({
          method: 'get',
          path: '/thing',
          xEnabledBy: { feature: 'linkCards' },
          xGuard: [publicGuard],
          summary: 'Get thing',
          responses: { 204: { description: 'Done' } },
        }),
      },
    );
    expect(getThing).toMatchObject({ 'x-enabled-by': { service: 'mcp', feature: 'linkCards' } });

    const app = new OpenAPIHono<Env>();
    app.openapi(getThing, (ctx) => ctx.body(null, 204));
    app.onError((error, ctx) => ctx.body(null, error instanceof AppError && error.status === 404 ? 404 : 500));
    const statusWith = async (moduleOn: boolean, routeOn: boolean) => {
      service.enabled = moduleOn;
      feature.linkCards = routeOn;
      return (await app.request('/thing')).status;
    };
    expect(await statusWith(true, true)).toBe(204);
    expect(await statusWith(false, true)).toBe(404);
    expect(await statusWith(true, false)).toBe(404);
    // The MCP tool list and the docs read the documented object: it is on only while both switches are.
    expect(isSwitchOn({ service: 'mcp', feature: 'linkCards' })).toBe(false);
    service.enabled = true;
    feature.linkCards = true;
    expect(isSwitchOn({ service: 'mcp', feature: 'linkCards' })).toBe(true);
    service.enabled = false;
    expect(isSwitchOn({ service: 'mcp', feature: 'linkCards' })).toBe(false);
  });

  it.each([
    { label: 'a put', method: 'put', path: '/things/{id}', id: 'updateThing', error: /put replaces a whole resource/ },
    { label: 'a body on a get', method: 'get', path: '/things', id: 'listThings', body: true, error: /a get carries no request body/ },
    { label: 'a body on a delete', method: 'delete', path: '/things', id: 'deleteThings', body: true, error: /a delete carries no request body/ },
    {
      label: 'a segment that is no kebab-case',
      method: 'get',
      path: '/myThings',
      id: 'listThings',
      error: /"myThings" is not lowercase kebab-case.*"my-things"/,
    },
    { label: 'a verb written after a param', method: 'post', path: '/things/{id}:archive', id: 'archiveThing', error: /holds a colon.*\/~verb/ },
    {
      label: 'a verb that is not the last segment',
      method: 'post',
      path: '/things/~archive/{id}',
      id: 'archiveThing',
      error: /~archive is not the last segment/,
    },
    { label: 'a verb that is no kebab-case', method: 'post', path: '/things/~markRead', id: 'markReadThings', error: /"markRead".*~mark-read/ },
    { label: 'a verb on a patch', method: 'patch', path: '/things/{id}/~archive', id: 'archiveThing', error: /~archive is a patch/ },
    {
      label: 'an operationId that does not lead with the verb',
      method: 'post',
      path: '/things/~batch-delete',
      id: 'deleteThings',
      error: /does not lead with the verb/,
    },
  ] as const)('rejects at boot a route that breaks the resource conventions: $label', ({ method, path, id, error, ...route }) => {
    const create = () =>
      createXRoute({
        operationId: id,
        method,
        path,
        xGuard: [publicGuard],
        tags: ['things'],
        summary: 'Thing',
        request: 'body' in route ? { body: jsonBody(itemSchema) } : undefined,
        responses: { 204: { description: 'Done' } },
      });
    expect(create).toThrow(error);
  });

  it.each([
    { method: 'get', path: '/organizations', id: 'listOrganizations' },
    { method: 'get', path: '/.well-known/oauth-protected-resource', id: 'getMetadata' },
    { method: 'post', path: '/things/{id}/~mark-read', id: 'markThingRead' },
    { method: 'get', path: '/things/~count', id: 'countThings' },
  ] as const)('takes a route that keeps the resource conventions: $method $path (positive control)', ({ method, path, id }) => {
    const route = { operationId: id, method, path, xGuard: [publicGuard], tags: ['things'], summary: 'Thing' };
    expect(() => createXRoute({ ...route, responses: { 204: { description: 'Done' } } })).not.toThrow();
  });

  it('rejects a tool route whose guards take no access token, and identifies it', () => {
    const toolRoute = (guard: XMiddlewareHandler) =>
      createXRoute({
        operationId: 'getThings',
        method: 'get',
        path: '/things',
        xGuard: [guard],
        xMcpTool: { entity: 'attachment' },
        tags: ['things'],
        summary: 'Get things',
        responses: { 204: { description: 'Done' } },
      });

    expect(() => toolRoute(userGuard)).toThrow(/getThings \(get \/things\) takes no access token: its guards accept cookieAuth only/);

    // Positive controls: a guard that takes a token, and a public route, which asks for no proof at all.
    expect(toolRoute(actorGuard)).toMatchObject({ 'x-mcp-tool': { entity: 'attachment' } });
    expect(toolRoute(publicGuard)).toMatchObject({ 'x-mcp-tool': { entity: 'attachment' } });
  });

  it('types a handler on what its route’s guards set: a read of what no guard set fails the typecheck', () => {
    const app = new OpenAPIHono<Env>();
    const responses = { 200: json('Thing', itemSchema) };
    const inOrganization = createXRoute({
      operationId: 'readsOrganization',
      method: 'get',
      path: '/in',
      xGuard: [userGuard, tenantGuard, orgGuard],
      tags: ['things'],
      summary: 'Reads',
      responses,
    });
    app.openapi(inOrganization, (ctx) => ctx.json({ id: `${ctx.var.user.id}${ctx.var.tenant.id}${ctx.var.organization.id}` }, 200));
    const signedIn = createXRoute({
      operationId: 'readsUser',
      method: 'get',
      path: '/out',
      xGuard: [userGuard],
      tags: ['things'],
      summary: 'Reads',
      responses,
    });
    // @ts-expect-error no guard of this route sets the organization
    app.openapi(signedIn, (ctx) => ctx.json({ id: `${ctx.var.user.id}${ctx.var.organization.id}` }, 200));
    expect(app.routes.map((route) => route.path)).toEqual(expect.arrayContaining(['/in', '/out']));
  });
});
