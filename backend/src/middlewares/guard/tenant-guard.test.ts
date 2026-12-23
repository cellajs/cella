// review:unreviewed

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findUserSsoConnection } from '#/modules/connections/connections-queries';
import { holdsMembershipInTenant } from '#/modules/memberships/memberships-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { setAdmittedUserActor } from './admitted-bindings';
import { setServiceActor } from './machine-guard';
import { clearTenantCache, setTenantCache } from './tenant-cache';
import { tenantGuard } from './tenant-guard';
import { thrownBy } from './tests/thrown-by';

vi.mock('#/modules/connections/connections-queries', () => ({ findUserSsoConnection: vi.fn() }));
vi.mock('#/modules/memberships/memberships-queries', () => ({ holdsMembershipInTenant: vi.fn() }));
// Spied, not replaced: a case asserts that no lookup ran.
vi.mock('#/modules/tenants/load-tenant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/modules/tenants/load-tenant')>();
  return { loadTenant: vi.fn(actual.loadTenant) };
});

// The tenant row comes from the cache: these cases never reach the database lookup.
const testOrgId = '0193e2c1-7a00-7000-8000-000000000001';
const otherOrgId = '0193e2c1-7a00-7000-8000-000000000002';

// A test mock: the row holds only the fields the guard reads.
const tenantRow = (status = 'active', authMethods: string[] = []) =>
  ({ id: testOrgId, status, createdBy: 'founder', restrictions: {}, authMethods }) as never;

// A test mock: a binding without its ids and stamps.
const membership = (organizationId: string) =>
  ({ channelType: 'organization', channelId: organizationId, organizationId, role: 'member', userId: 'u1' }) as never;

interface Actor {
  kind: 'user' | 'service_account';
  id: string;
  bindings: unknown[];
  scopes: null;
  organizationId?: string;
  authMethod?: string | null;
  connectionId?: string;
}

/** The context the actor's guard leaves behind, with its bindings admitted per tenant. */
const mockCtx = async (opts: { actor?: Actor; isSystemAdmin?: boolean; organizationId?: string | undefined }) => {
  const vars: Record<string, unknown> = { isSystemAdmin: opts.isSystemAdmin ?? false };
  const ctx = {
    req: { param: (name: string) => (name === 'organizationId' ? opts.organizationId : undefined) },
    var: vars,
    set: vi.fn((key: string, value: unknown) => {
      vars[key] = value;
    }),
  };
  const { actor } = opts;
  if (actor?.kind === 'user') await setAdmittedUserActor(ctx as never, actor as never, actor.bindings as never);
  else if (actor) {
    // A test mock: the stub context holds only `var` and `set`, and the actor stands in for the account row.
    await setServiceActor(ctx as never, actor as never, [], { type: 'api_key', id: 'key1' });
  }
  return ctx;
};

const run = async (ctx: Awaited<ReturnType<typeof mockCtx>>) => {
  const next = vi.fn();
  await tenantGuard(ctx as never, next);
  return next;
};

const runExpectingError = (ctx: Awaited<ReturnType<typeof mockCtx>>) => thrownBy(() => run(ctx), 'tenantGuard');

const user = (bindings: unknown[]): Actor => ({ kind: 'user', id: 'u1', bindings, scopes: null });
const service = (organizationId: string, bindings: unknown[] = [membership(organizationId)]): Actor => ({
  kind: 'service_account',
  id: 'sa1',
  organizationId,
  bindings,
  scopes: null,
});

describe('tenantGuard', () => {
  beforeEach(() => {
    clearTenantCache();
    setTenantCache(testOrgId, tenantRow());
    vi.mocked(findUserSsoConnection).mockReset().mockResolvedValue(undefined);
    vi.mocked(holdsMembershipInTenant).mockReset().mockResolvedValue(true);
  });

  describe('sign-in methods (tenants.authMethods)', () => {
    const bound = { id: 'conn-1' };
    const member = (authMethod: string | null, connectionId?: string): Actor => ({
      ...user([membership(testOrgId)]),
      authMethod,
      connectionId,
    });

    it('rejects a member who holds an identity through the connection but signed in another way, stating the entry', async () => {
      setTenantCache(testOrgId, tenantRow('active', ['surfconext']));
      vi.mocked(findUserSsoConnection).mockResolvedValue(bound);

      const error = await runExpectingError(await mockCtx({ actor: member('magic'), organizationId: testOrgId }));
      expect(error.status).toBe(403);
      expect(error.type).toBe('sso_required');
      expect(error.meta).toMatchObject({ connectionId: 'conn-1', entryPath: '/auth/sso/conn-1' });

      // A token issued before the claim existed carries no method: rejected the same way.
      expect((await runExpectingError(await mockCtx({ actor: member(null), organizationId: testOrgId }))).type).toBe('sso_required');

      // The system role exempts no member from the policy.
      expect((await runExpectingError(await mockCtx({ actor: member('magic'), isSystemAdmin: true, organizationId: testOrgId }))).type).toBe(
        'sso_required',
      );

      // An identity without a membership learns nothing of the tenant's sign-in methods.
      vi.mocked(holdsMembershipInTenant).mockResolvedValue(false);
      const former = await runExpectingError(await mockCtx({ actor: { ...user([]), authMethod: 'magic' }, organizationId: testOrgId }));
      expect(former.type).toBe('forbidden');
      expect(former.meta).toEqual({ resource: 'tenant' });
    });

    it('admits an allowed method without a lookup, a federation sign-in through the connection, an external without an identity, a service account, and every tenant without a policy', async () => {
      setTenantCache(testOrgId, tenantRow('active', ['surfconext', 'passkey']));
      expect(await run(await mockCtx({ actor: member('passkey'), organizationId: testOrgId }))).toHaveBeenCalled();
      expect(findUserSsoConnection).not.toHaveBeenCalled();

      vi.mocked(findUserSsoConnection).mockResolvedValue(bound);
      expect(await run(await mockCtx({ actor: member('surfconext', 'conn-1'), organizationId: testOrgId }))).toHaveBeenCalled();

      vi.mocked(findUserSsoConnection).mockResolvedValue(undefined);
      expect(await run(await mockCtx({ actor: member('magic'), organizationId: testOrgId }))).toHaveBeenCalled();
      expect(findUserSsoConnection).toHaveBeenCalledWith(expect.anything(), { userId: 'u1', organizationId: testOrgId });

      vi.mocked(findUserSsoConnection).mockResolvedValue(bound);
      expect(await run(await mockCtx({ actor: service(testOrgId), organizationId: testOrgId }))).toHaveBeenCalled();

      setTenantCache(testOrgId, tenantRow('active', []));
      expect(await run(await mockCtx({ actor: member('magic'), organizationId: testOrgId }))).toHaveBeenCalled();
    });
  });

  it('admits a member of the organization and sets the tenant and the lowercased organization id', async () => {
    const ctx = await mockCtx({ actor: user([membership(testOrgId)]), organizationId: testOrgId.toUpperCase() });
    const next = await run(ctx);
    expect(next).toHaveBeenCalled();
    expect(ctx.set).toHaveBeenCalledWith('organizationId', testOrgId);
    expect(ctx.set).toHaveBeenCalledWith('tenant', tenantRow());
  });

  it('rejects a user with no membership in the organization', async () => {
    const error = await runExpectingError(await mockCtx({ actor: user([membership(otherOrgId)]), organizationId: testOrgId }));
    expect(error.status).toBe(403);
  });

  it("rejects a system admin and the tenant's creator without a membership", async () => {
    const systemAdmin = await runExpectingError(await mockCtx({ actor: user([]), isSystemAdmin: true, organizationId: testOrgId }));
    expect(systemAdmin.status).toBe(403);
    expect(systemAdmin.meta).toEqual({ resource: 'tenant' });

    const creator: Actor = { kind: 'user', id: 'founder', bindings: [], scopes: null };
    const error = await runExpectingError(await mockCtx({ actor: creator, organizationId: testOrgId }));
    expect(error.status).toBe(403);
    expect(error.meta).toEqual({ resource: 'tenant' });
  });

  it('rejects a service account whose API key belongs to another organization, before any lookup', async () => {
    const ctx = await mockCtx({ actor: service(testOrgId), organizationId: otherOrgId });
    vi.mocked(loadTenant).mockClear();
    const error = await runExpectingError(ctx);
    expect(error.status).toBe(403);
    expect(loadTenant).not.toHaveBeenCalled();
  });

  it('admits a service account in its own organization only when it holds a grant there', async () => {
    expect(await run(await mockCtx({ actor: service(testOrgId), organizationId: testOrgId }))).toHaveBeenCalled();
    const error = await runExpectingError(await mockCtx({ actor: service(testOrgId, []), organizationId: testOrgId }));
    expect(error.status).toBe(403);
    const elsewhere = await runExpectingError(await mockCtx({ actor: service(testOrgId, [membership(otherOrgId)]), organizationId: testOrgId }));
    expect(elsewhere.status).toBe(403);
  });

  it('rejects an inactive tenant alike for a member and an outsider, an id of another shape, and a missing id', async () => {
    setTenantCache(testOrgId, tenantRow('suspended'));
    const member = await runExpectingError(await mockCtx({ actor: user([membership(testOrgId)]), organizationId: testOrgId }));
    expect(member.status).toBe(403);
    expect(member.meta).toEqual({ resource: 'tenant' });

    const outsider = await runExpectingError(await mockCtx({ actor: user([membership(otherOrgId)]), organizationId: testOrgId }));
    expect(outsider.status).toBe(403);
    expect(outsider.meta).toEqual({ resource: 'tenant' });

    // An id that is no UUID never reaches the uuid column: the same 403 as an unknown tenant.
    const malformed = await runExpectingError(await mockCtx({ actor: user([]), organizationId: 'acme' }));
    expect(malformed.status).toBe(403);
    expect(malformed.meta).toEqual({ resource: 'tenant' });

    expect((await runExpectingError(await mockCtx({ actor: user([]), organizationId: undefined }))).status).toBe(400);
  });
});
