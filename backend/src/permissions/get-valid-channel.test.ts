// review:unreviewed

import { checkAccess } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { getValidChannel, resolveChannelInOrganization } from '#/permissions/get-valid-channel';

type ChannelContext = Parameters<typeof getValidChannel>[0];

vi.mock('#/modules/entities/entities-queries', () => ({ resolveEntity: vi.fn() }));
vi.mock('shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared')>()),
  checkAccess: vi.fn(),
  rowToCheck: vi.fn((entityType: string) => ({ entityType })),
}));

const org = 'org-a';

/** The entity lookup and the permission engine are mocked: the tests check how a verdict becomes a 404 or a 403. */
describe('getValidChannel rejections', () => {
  const ctx = (scope: Partial<{ organizationId: string }> = {}, bindings: unknown[] = []) =>
    ({ var: { db: {}, userId: 'user-1', actor: { id: 'user-1', bindings, scopes: null }, ...scope } }) as unknown as ChannelContext;

  const organization = { id: org, entityType: 'organization' as const };

  beforeEach(() => {
    vi.mocked(resolveEntity).mockReset();
    vi.mocked(checkAccess).mockReset().mockReturnValue({ allowed: true, membership: null });
  });

  it('reads a channel the engine denies `read` on as 404, whatever the action asked', async () => {
    vi.mocked(resolveEntity, { partial: true }).mockResolvedValue(organization);
    vi.mocked(checkAccess).mockReturnValue({ allowed: false, membership: null });
    for (const action of ['read', 'update'] as const) {
      await expect(getValidChannel(ctx({ organizationId: org }), org, 'organization', action)).rejects.toMatchObject({
        status: 404,
        type: 'not_found',
      });
    }
  });

  it('returns 403 when the caller reads the channel but the engine denies the action', async () => {
    vi.mocked(resolveEntity, { partial: true }).mockResolvedValue(organization);
    vi.mocked(checkAccess).mockImplementation((_access, action) => ({ allowed: action === 'read', membership: null }));
    await expect(getValidChannel(ctx({ organizationId: org }), org, 'organization', 'update')).rejects.toMatchObject({
      status: 403,
      type: 'forbidden',
      meta: { action: 'update' },
    });
  });

  it('reads a published channel on a context without an actor, as a public route has', async () => {
    vi.mocked(resolveEntity, { partial: true }).mockResolvedValue(organization);
    // The mocked resolver reads no variable: a visitor context needs only the organization.
    const visitor = { var: { db: {}, organizationId: org } } as unknown as ChannelContext;
    await expect(getValidChannel(visitor, org, 'organization', 'read')).resolves.toEqual({ entity: organization, membership: null });
  });

  it('returns a draft to a member of the channel itself', async () => {
    const draft = { ...organization, publishedAt: null };
    vi.mocked(resolveEntity, { partial: true }).mockResolvedValue(draft);
    const member = ctx({ organizationId: org }, [{ channelType: 'organization', channelId: org, organizationId: org, role: 'member' }]);
    await expect(getValidChannel(member, org, 'organization', 'read')).resolves.toEqual({ entity: draft, membership: null });
  });

  it('resolveChannelInOrganization returns the row in scope without consulting the engine', async () => {
    vi.mocked(resolveEntity, { partial: true }).mockResolvedValue(organization);
    await expect(resolveChannelInOrganization(ctx({ organizationId: org }), org, 'organization')).resolves.toEqual(organization);
    expect(checkAccess).not.toHaveBeenCalled();
  });
});
