// review:unreviewed

import { checkAccessPerRow, type EntityActionType } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { splitByPermission } from '#/permissions/split-by-permission';

vi.mock('#/db/db', () => ({ baseDb: { kind: 'baseDb' } }));
vi.mock('#/db/tenant-transaction', () => ({
  tenantRead: vi.fn((ctx: ActorContext, fn: (readCtx: ActorContext) => unknown) => fn(ctx)),
}));
vi.mock('#/modules/entities/entities-queries', () => ({ resolveEntities: vi.fn() }));
vi.mock('shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared')>()),
  checkAccessPerRow: vi.fn(),
  rowToCheck: vi.fn(() => ({})),
}));

const tenant = 'tenant-a';
const org = 'org-a';

describe('splitByPermission', () => {
  const ctx = { var: { db: baseDb, tenantId: tenant, organizationId: org, actor: { kind: 'user', id: 'user-1', bindings: [], scopes: null } } };
  const caller = ctx as unknown as ActorContext;

  const row = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    tenantId: tenant,
    organizationId: org,
    createdBy: 'user-1',
    ...overrides,
  });

  const engineDenies = (denied: Partial<Record<EntityActionType, string[]>>) =>
    vi.mocked(checkAccessPerRow, { partial: true }).mockImplementation((_access, action) => ({
      get: (id: string) => ({ allowed: !denied[action]?.includes(id), membership: null }),
    }));

  // `allowed` must name the same rows as `allowedIds`. A batch update writes those rows.
  const outcome = (split: Awaited<ReturnType<typeof splitByPermission>>) => ({ ...split, allowed: split.allowed.map((entity) => entity.id) });

  beforeEach(() => {
    vi.mocked(resolveEntities).mockReset();
    vi.mocked(checkAccessPerRow).mockReset();
    engineDenies({});
  });

  it('lists the refused ids in request order, so a denied row and a missing one read alike', async () => {
    vi.mocked(resolveEntities, { partial: true, deep: true }).mockResolvedValue([
      row('own'),
      row('denied'),
      row('foreign', { organizationId: 'org-b' }),
    ]);
    engineDenies({ delete: ['denied'] });

    const split = await splitByPermission(caller, 'delete', 'attachment', ['denied', 'missing', 'own', 'foreign']);

    expect(outcome(split)).toEqual({ allowedIds: ['own'], refusedIds: ['denied', 'missing', 'foreign'], allowed: ['own'] });
  });

  it('acts on a row named in another letter case, as the single read does, under the id the row has', async () => {
    const stored = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    vi.mocked(resolveEntities, { partial: true, deep: true }).mockResolvedValue([row(stored)]);

    const split = await splitByPermission(caller, 'delete', 'attachment', [stored.toUpperCase(), stored, 'missing']);

    expect(outcome(split)).toEqual({ allowedIds: [stored], refusedIds: ['missing'], allowed: [stored] });
  });

  it('must not act on a row the caller may not read, as the single read answers it as missing', async () => {
    vi.mocked(resolveEntities, { partial: true, deep: true }).mockResolvedValue([row('unreadable'), row('readable')]);
    engineDenies({ read: ['unreadable'] });

    const split = await splitByPermission(caller, 'delete', 'attachment', ['unreadable', 'readable']);

    expect(outcome(split)).toEqual({ allowedIds: ['readable'], refusedIds: ['unreadable'], allowed: ['readable'] });
  });

  it('refuses a batch that may act on none of its ids, whatever each id names', async () => {
    vi.mocked(resolveEntities, { partial: true, deep: true }).mockResolvedValue([row('unreadable')]);
    engineDenies({ read: ['unreadable'] });

    await expect(splitByPermission(caller, 'delete', 'attachment', ['unreadable', 'missing'])).rejects.toMatchObject({
      status: 403,
      type: 'forbidden',
    });
  });
});
