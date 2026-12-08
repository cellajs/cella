import { OpenAPIHono, z } from '@hono/zod-openapi';
import { hierarchy } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { createXRoute, json } from '#/core/x-routes';
import { readClassOf } from '#/permissions/read-class';
import { clearRangeAnswers, sharedRangeAnswers } from './range-answers';

// Each case asks what a request of another reader, or one the guards refuse, can get from an answer kept for a reader.
const state = vi.hoisted(() => ({ writes: 0 }));
vi.mock('#/db/tenant-context', async (importOriginal) => ({ ...(await importOriginal<object>()), tenantWriteCount: () => state.writes }));

// Two admins and a member read every row, and an author reads the rows it wrote.
const filters: Record<string, object> = {
  admin1: { orgWide: true, scopes: [] },
  admin2: { orgWide: true, scopes: [] },
  member: { orgWide: true, scopes: [] },
  author: { orgWide: false, scopes: [{ channelType: 'organization', channelIds: ['org-1'], condition: 'own' }] },
};
vi.mock('#/permissions/collection-scope', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveCollectionReadFilter: (access: { actorId: string }) => filters[access.actorId],
}));

const adminRole = hierarchy.getMostPrivilegedRole('organization');
const memberRole = hierarchy.getDefaultRole('organization');
const roles: Record<string, string> = { admin1: adminRole, admin2: adminRole, member: memberRole, author: memberRole };
const bindingsOf = (userId: string) => [{ channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: roles[userId] }];

// Stands in for the guard chain: a session its tenant's sign-in policy refuses, or a removed member, is refused.
const standInGuard = xMiddleware<Env>(
  { functionName: 'standInGuard', type: 'x-guard', security: [{ cookieAuth: [] }], provides: ['actor', 'tenant', 'organization'], errors: [403] },
  async (ctx, next) => {
    const userId = ctx.req.header('x-test-user') ?? '';
    if (!roles[userId]) return ctx.json({ refused: userId }, 403);
    ctx.set('actor', { kind: 'user', id: userId, bindings: bindingsOf(userId), scopes: null } as never);
    ctx.set('isSystemAdmin', false);
    ctx.set('tenantId', 'tenant-1');
    ctx.set('organization', { id: 'org-1' } as never);
    return next();
  },
);

let routeRuns = 0;
/** Holds the route's answer back while set, for a request that has to arrive during a read. */
let gate: Promise<void> | undefined;

// Built by `createXRoute`, so the cache sits where every route puts it.
const app = new OpenAPIHono<Env>().openapi(
  createXRoute({
    operationId: 'listRows',
    method: 'get',
    path: '/{tenantId}/{organizationId}/rows',
    xCache: [sharedRangeAnswers('attachment')],
    xGuard: [standInGuard],
    tags: ['things'],
    summary: 'List rows',
    responses: { 200: json('Rows', z.object({ answeredFor: z.string() })) },
  }),
  async (ctx) => {
    routeRuns++;
    await gate;
    return ctx.json({ answeredFor: ctx.var.actor.id }, 200);
  },
);

const range = '/tenant-1/org-1/rows?afterSeq=6&untilSeq=7';
const get = (userId: string, url = range) => app.request(url, { headers: { 'x-test-user': userId } });

describe('sharedRangeAnswers', () => {
  beforeEach(() => {
    clearRangeAnswers();
    state.writes = 0;
    routeRuns = 0;
    gate = undefined;
  });

  it('serves the answer one reader was given to another reader of its read class', async () => {
    await get('admin1');

    const second = await get('admin2');

    expect(second.status).toBe(200);
    expect(second.headers.get('x-range-answer')).toBe('kept');
    expect(await second.json()).toEqual({ answeredFor: 'admin1' });
    expect(routeRuns).toBe(1);
  });

  it.each(['sso-refused', 'removed'])('gives a request the guards refuse (%s) no kept answer', async (userId) => {
    await get('admin1');

    const refused = await get(userId);

    expect(refused.status).toBe(403);
    expect(refused.headers.get('x-range-answer')).toBeNull();
  });

  it('gives a member of another role who reads the same rows its own answer', async () => {
    await get('admin1');

    const member = await get('member');

    expect(member.headers.get('x-range-answer')).toBeNull();
    expect(await member.json()).toEqual({ answeredFor: 'member' });
    expect(routeRuns).toBe(2);
  });

  it('serves a kept answer for its own URL alone, and keeps none for a read that names no range', async () => {
    await get('admin1');
    await get('admin1', '/tenant-1/org-1/rows');

    const otherRange = await get('admin2', '/tenant-1/org-1/rows?afterSeq=0&untilSeq=7');
    const list = await get('admin2', '/tenant-1/org-1/rows');

    expect(await otherRange.json()).toEqual({ answeredFor: 'admin2' });
    expect(await list.json()).toEqual({ answeredFor: 'admin2' });
  });

  it('serves no kept answer once a write of its tenant committed', async () => {
    await get('admin1');
    state.writes++;

    const afterWrite = await get('admin2');

    expect(await afterWrite.json()).toEqual({ answeredFor: 'admin2' });
    expect(afterWrite.headers.get('x-range-answer')).toBeNull();
  });

  it('gives no request the answer of a read that a write crossed, whether it waited before or after the write', async () => {
    const release = Promise.withResolvers<void>();
    gate = release.promise;
    const first = get('admin1');
    await vi.waitFor(() => expect(routeRuns).toBe(1));
    const waitedBefore = get('admin2');

    state.writes++;
    const waitedAfter = get('admin2');
    release.resolve();

    expect(await (await first).json()).toEqual({ answeredFor: 'admin1' });
    expect(await (await waitedBefore).json()).toEqual({ answeredFor: 'admin2' });
    expect(await (await waitedAfter).json()).toEqual({ answeredFor: 'admin2' });
    // The two that waited share one read between them.
    expect(routeRuns).toBe(2);
  });

  it('serves a kept answer a bounded number of times, then runs the route', async () => {
    await get('admin1');

    let kept = 0;
    while ((await get('admin2')).headers.get('x-range-answer') === 'kept') kept++;

    expect(kept).toBeGreaterThan(0);
    expect(routeRuns).toBe(2);
  });
});

describe('readClassOf', () => {
  const access = (actorId: string, scopes: string[] | null = null) =>
    ({ actorId, isSystemAdmin: false, memberships: bindingsOf(actorId), scopes }) as never;

  it('puts readers of the same rows and roles in one class, and a reader of another role in another', () => {
    expect(readClassOf(access('admin1'), 'attachment', 'org-1')).toBe(readClassOf(access('admin2'), 'attachment', 'org-1'));
    expect(readClassOf(access('member'), 'attachment', 'org-1')).not.toBe(readClassOf(access('admin1'), 'attachment', 'org-1'));
  });

  it('gives an API key or a token with a scope mask a class apart from the session of its actor', () => {
    expect(readClassOf(access('admin1', ['attachment:read']), 'attachment', 'org-1')).not.toBe(readClassOf(access('admin1'), 'attachment', 'org-1'));
  });

  it('gives a reader of its own rows no class to share', () => {
    expect(readClassOf(access('author'), 'attachment', 'org-1')).toBeNull();
  });
});
