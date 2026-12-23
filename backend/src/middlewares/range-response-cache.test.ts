// review:unreviewed

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { hierarchy } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { createXRoute, json } from '#/core/x-routes';
import { permissionCacheKeyOf } from '#/permissions/permission-cache-key';
import { clearRangeResponseCache, rangeResponseCache } from './range-response-cache';

const state = vi.hoisted(() => ({ writes: 0 }));
vi.mock('#/db/tenant-transaction', async (importOriginal) => ({ ...(await importOriginal<object>()), tenantWriteCount: () => state.writes }));

const everyRow = [{ channelType: 'organization', channelIds: new Set(['org-1']), notIn: [] }];
const grants: Record<string, unknown> = {
  admin1: everyRow,
  admin2: everyRow,
  member: everyRow,
  author: [{ channelType: 'organization', channelIds: new Set(['org-1']), condition: 'own', notIn: [] }],
};
vi.mock('shared', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readGrants: (access: { actorId: string }) => grants[access.actorId],
}));

const adminRole = hierarchy.getMostPrivilegedRole('organization');
const memberRole = hierarchy.getLeastPrivilegedRole('organization');
const roles: Record<string, string> = { admin1: adminRole, admin2: adminRole, member: memberRole, author: memberRole };
const bindingsOf = (userId: string) => [{ channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: roles[userId] }];

const standInGuard = xMiddleware(
  { functionName: 'standInGuard', type: 'x-guard', security: [{ cookieAuth: [] }], provides: ['actor', 'tenant', 'organization'], errors: [403] },
  async (ctx, next) => {
    const userId = ctx.req.header('x-test-user') ?? '';
    if (!roles[userId]) return ctx.json({ rejected: userId }, 403);
    // Partial actor fixture: stand-in guard only populates fields read by rangeResponseCache.
    ctx.set('actor', { kind: 'user', id: userId, bindings: bindingsOf(userId), scopes: null } as never);
    ctx.set('organizationId', 'org-1');
    // Partial organization fixture: only id is read by rangeResponseCache.
    ctx.set('organization', { id: 'org-1' } as never);
    return next();
  },
);

let routeRuns = 0;
let gate: Promise<void> | undefined;

const app = new OpenAPIHono<Env>().openapi(
  createXRoute({
    operationId: 'listRows',
    method: 'get',
    path: '/organizations/{organizationId}/rows',
    xCache: [rangeResponseCache('attachment')],
    xGuard: [standInGuard],
    tags: ['things'],
    summary: 'List rows',
    responses: { 200: json('Rows', z.object({ servedFor: z.string() })) },
  }),
  async (ctx) => {
    routeRuns++;
    await gate;
    return ctx.json({ servedFor: ctx.var.actor.id }, 200);
  },
);

const range = '/organizations/org-1/rows?afterSeq=6&untilSeq=7';
const get = (userId: string, url = range) => app.request(url, { headers: { 'x-test-user': userId } });

describe('rangeResponseCache', () => {
  beforeEach(() => {
    clearRangeResponseCache();
    state.writes = 0;
    routeRuns = 0;
    gate = undefined;
  });

  it('serves a cached response to another reader with the same permission cache key', async () => {
    await get('admin1');

    const second = await get('admin2');

    expect(second.status).toBe(200);
    expect(second.headers.get('x-range-cache')).toBe('hit');
    expect(await second.json()).toEqual({ servedFor: 'admin1' });
    expect(routeRuns).toBe(1);
  });

  it.each(['sso-rejected', 'removed'])('never serves a cached response when guards reject (%s)', async (userId) => {
    await get('admin1');

    const rejected = await get(userId);

    expect(rejected.status).toBe(403);
    expect(rejected.headers.get('x-range-cache')).toBeNull();
  });

  it('separates cached responses by organization role even when rows match', async () => {
    await get('admin1');

    const member = await get('member');

    expect(member.headers.get('x-range-cache')).toBeNull();
    expect(await member.json()).toEqual({ servedFor: 'member' });
    expect(routeRuns).toBe(2);
  });

  it('caches only exact range URLs and skips non-range list requests', async () => {
    await get('admin1');
    await get('admin1', '/organizations/org-1/rows');

    const otherRange = await get('admin2', '/organizations/org-1/rows?afterSeq=0&untilSeq=7');
    const list = await get('admin2', '/organizations/org-1/rows');

    expect(await otherRange.json()).toEqual({ servedFor: 'admin2' });
    expect(await list.json()).toEqual({ servedFor: 'admin2' });
  });

  it('caches range fetches with maxPageSize and bypasses requests with extra filter params', async () => {
    await get('admin1', `${range}&maxPageSize=50`);
    await get('admin1', `${range}&onlyMine=true`);

    const paged = await get('admin2', `${range}&maxPageSize=50`);
    const filtered = await get('admin2', `${range}&onlyMine=true`);

    expect(paged.headers.get('x-range-cache')).toBe('hit');
    expect(filtered.headers.get('x-range-cache')).toBeNull();
    expect(await filtered.json()).toEqual({ servedFor: 'admin2' });
  });

  it('invalidates cached responses after a tenant write commits', async () => {
    await get('admin1');
    state.writes++;

    const afterWrite = await get('admin2');

    expect(await afterWrite.json()).toEqual({ servedFor: 'admin2' });
    expect(afterWrite.headers.get('x-range-cache')).toBeNull();
  });

  it('never serves an in-flight read crossed by a tenant write', async () => {
    const release = Promise.withResolvers<void>();
    gate = release.promise;
    const first = get('admin1');
    await vi.waitFor(() => expect(routeRuns).toBe(1));
    const waitedBefore = get('admin2');

    state.writes++;
    const waitedAfter = get('admin2');
    release.resolve();

    expect(await (await first).json()).toEqual({ servedFor: 'admin1' });
    expect(await (await waitedBefore).json()).toEqual({ servedFor: 'admin2' });
    expect(await (await waitedAfter).json()).toEqual({ servedFor: 'admin2' });
    expect(routeRuns).toBe(2);
  });

  it('stops serving a cached entry after maxServesPerEntry hits', async () => {
    await get('admin1');

    let hits = 0;
    while ((await get('admin2')).headers.get('x-range-cache') === 'hit') hits++;

    expect(hits).toBeGreaterThan(0);
    expect(routeRuns).toBe(2);
  });
});

describe('permissionCacheKeyOf', () => {
  // Minimal Access fixture: permissionCacheKeyOf only inspects bindings and scopes.
  const access = (actorId: string, scopes: string[] | null = null) => ({ actorId, bindings: bindingsOf(actorId), scopes }) as never;

  it('matches readers with identical roles and separates different roles', () => {
    expect(permissionCacheKeyOf(access('admin1'), 'attachment', 'org-1')).toBe(permissionCacheKeyOf(access('admin2'), 'attachment', 'org-1'));
    expect(permissionCacheKeyOf(access('member'), 'attachment', 'org-1')).not.toBe(permissionCacheKeyOf(access('admin1'), 'attachment', 'org-1'));
  });

  it('separates scoped API keys or access tokens from unmasked sessions', () => {
    expect(permissionCacheKeyOf(access('admin1', ['attachment:read']), 'attachment', 'org-1')).not.toBe(
      permissionCacheKeyOf(access('admin1'), 'attachment', 'org-1'),
    );
  });

  it('returns null when grants have an own condition', () => {
    expect(permissionCacheKeyOf(access('author'), 'attachment', 'org-1')).toBeNull();
  });
});
