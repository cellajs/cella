// review:unreviewed

import { eq } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb, getSeedDb } from '#/db/db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { invalidateCache } from './invalidate-cache';
import { clearOrgCache, setOrgCache } from './org-cache';
import { orgGuard } from './org-guard';
import { thrownBy } from './tests/thrown-by';

const orgId = '0193e2c1-7a00-7000-8000-000000000001';

const orgRow = { id: orgId, entityType: 'organization', name: 'Org', slug: 'org', organizationFlags: {}, setupConfig: {} };

/** `channelType` is a plain string: channels below the organization exist only in an app's hierarchy. */
// `userId` tells a user's membership row apart from a service account's binding.
const membership = (channelType: string, organizationId: string) =>
  ({ channelType, organizationId, channelId: 'channel-1', role: 'member', userId: 'user-1' }) as never;

// `execute` is the archived-channel lookup, which runs only in an app with a channel type below the organization.
const emptyDb = { select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }), execute: () => Promise.resolve({ rows: [] }) };

/** The context `tenantGuard` leaves behind: the organization id it admitted the actor to. */
const mockCtx = (opts: { memberships: unknown[]; organizationId?: string; db?: unknown }) => ({
  var: {
    db: (opts.db ?? emptyDb) as never,
    memberships: opts.memberships,
    // For a user, bindings and memberships hold the same rows.
    actor: { kind: 'user', id: 'user-1', bindings: opts.memberships, scopes: null },
    isSystemAdmin: false,
    organizationId: opts.organizationId ?? orgId,
  },
  set: vi.fn(),
});

const run = async (ctx: ReturnType<typeof mockCtx>) => {
  const next = vi.fn();
  await orgGuard(ctx as never, next);
  return next;
};

const runExpectingError = (ctx: ReturnType<typeof mockCtx>) => thrownBy(() => run(ctx), 'orgGuard');

describe('orgGuard: organization row', () => {
  beforeEach(() => {
    clearOrgCache();
    // A test mock: the row holds only the fields the guard reads.
    setOrgCache(orgId, orgRow as never);
  });

  it('exposes the row with the organization-level membership on the context', async () => {
    const ctx = mockCtx({ memberships: [membership('organization', orgId)] });

    const next = await run(ctx);

    expect(next).toHaveBeenCalled();
    const [, organization] = ctx.set.mock.calls.find(([key]) => key === 'organization') ?? [];
    expect((organization as { membership: unknown }).membership).toMatchObject({ channelType: 'organization' });
  });

  it('leaves membership null for a sub-channel member, since there is no organization-level row', async () => {
    const ctx = mockCtx({ memberships: [membership('course', orgId)] });

    expect(await run(ctx)).toHaveBeenCalled();

    const [, organization] = ctx.set.mock.calls.find(([key]) => key === 'organization') ?? [];
    expect((organization as { membership: unknown }).membership).toBeNull();
  });
});

describe('orgGuard: organization lookup', () => {
  const seedDb = getSeedDb();
  let organization: { id: string; name: string };

  beforeAll(async () => {
    const id = generateId();
    await seedDb.insert(tenantsTable).values({ id });
    [organization] = await seedDb
      .insert(organizationsTable)
      .values({ ...mockOrganization(), id })
      .returning({ id: organizationsTable.id, name: organizationsTable.name });
  });

  afterAll(async () => {
    await seedDb.delete(organizationsTable).where(eq(organizationsTable.id, organization.id));
    await seedDb.delete(tenantsTable).where(eq(tenantsTable.id, organization.id));
  });

  beforeEach(() => clearOrgCache());

  it('returns 404 for an organization id without a row', async () => {
    const missing = generateId();
    const error = await runExpectingError(mockCtx({ memberships: [membership('organization', missing)], organizationId: missing, db: baseDb }));
    expect(error).toMatchObject({ status: 404, type: 'not_found', entityType: 'organization' });
  });

  it('must not serve the row from before an update once `invalidateCache.org` dropped it', async () => {
    const read = async () => {
      const ctx = mockCtx({ memberships: [membership('organization', organization.id)], organizationId: organization.id, db: baseDb });
      await run(ctx);
      const [, resolved] = ctx.set.mock.calls.find(([key]) => key === 'organization') ?? [];
      return resolved as { name: string };
    };

    expect((await read()).name).toBe(organization.name);
    const rename = async (name: string) => {
      await seedDb.update(organizationsTable).set({ name }).where(eq(organizationsTable.id, organization.id));
    };
    await rename('renamed');
    onTestFinished(() => rename(organization.name));
    invalidateCache.org(organization.id);

    expect((await read()).name).toBe('renamed');
  });

  it('resolves the organization and exposes the stored row (positive control)', async () => {
    const ctx = mockCtx({ memberships: [membership('organization', organization.id)], organizationId: organization.id, db: baseDb });

    const next = await run(ctx);

    expect(next).toHaveBeenCalled();
    const [, resolved] = ctx.set.mock.calls.find(([key]) => key === 'organization') ?? [];
    expect(resolved).toMatchObject({ id: organization.id, name: organization.name });
  });
});
