import type { EntityHierarchy, ProductEntityType } from 'shared';
import { wideHierarchy, wideMembership } from 'shared/testing/wide-fixture';
import { describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '#/core/context';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { resolvePlacement } from '#/permissions/product-placement';

// Tasks live in projects, which the template's hierarchy has none of: the engine decides on the wide fixture's grants.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { getAllDecisions } = await import('shared/testing/policies');
  const { configureWidePermissions, wideOverrides, wideSubject } = await import('shared/testing/wide-fixture');
  const { policyMatrix } = configureWidePermissions(({ entityType, channels }) => {
    if (entityType === 'project') {
      channels.project.admin({ read: 1, update: 1 });
      channels.project.member({ read: 1 });
      channels.project.guest({ read: 1 });
    }
    if (entityType === 'task') {
      channels.project.admin({ create: 1, read: 1, update: 1 });
      channels.project.member({ create: 1, read: 1, update: 1 });
      channels.project.guest({ read: 1 });
    }
  });
  const buildSubjectFromEntity = (entityType: 'project' | 'task', row: Record<string, unknown> & { id: string }) => {
    const ancestors = wideOverrides.hierarchy?.getOrderedAncestors(entityType) ?? [];
    const channelIds = Object.fromEntries(ancestors.map((type) => [type, row[shared.entityIdColumnKey(type)] ?? null]));
    return wideSubject({ entityType, id: row.id, row, channelIds });
  };
  const checkAccess = (
    access: import('shared').Access,
    action: import('shared').EntityActionType,
    subject: import('shared').SubjectForPermission,
  ) => {
    const memberships = 'visitor' in access ? [] : access.memberships;
    const allowed =
      getAllDecisions(policyMatrix, memberships, subject, wideOverrides).can[action] && shared.scopeAllows(access, subject.entityType, action);
    return { allowed, membership: null };
  };
  return { ...shared, buildSubjectFromEntity, checkAccess };
});
vi.mock('#/modules/entities/entities-queries', () => ({ resolveEntity: vi.fn() }));

// The wide fixture's types are typed apart from the app's config.
const task = 'task' as unknown as ProductEntityType;
const hierarchy = wideHierarchy as unknown as EntityHierarchy;

const org = 'org-1';
const [p1, p2, p3] = ['project-1', 'project-2', 'project-3'];
const projects = new Map([p1, p2, p3].map((id) => [id, { id, entityType: 'project', tenantId: 'tenant-1', organizationId: org }]));
vi.mocked(resolveEntity).mockImplementation(async (_ctx, { identifier }) => projects.get(identifier) as never);

/** Cleo: a member of P1, a guest of P2, nobody in P3. */
const cleo = {
  var: {
    db: {},
    tenantId: 'tenant-1',
    organization: { id: org },
    organizationId: org,
    actor: { id: 'cleo', bindings: [wideMembership('project', p1, 'member'), wideMembership('project', p2, 'guest')], scopes: null },
    isSystemAdmin: false,
    archivedChannelIds: new Set<string>(),
  },
} as unknown as OrgContext;

/** Cleo's API key or access token, scoped to `scopes` alone. */
const cleoKey = (scopes: string[]) => ({ ...cleo, var: { ...cleo.var, actor: { ...cleo.var.actor, scopes } } }) as OrgContext;

/** Her task in P1, which she may update there. */
const stored = { id: 'task-1', organizationId: org, projectId: p1, createdBy: 'cleo' };

/** A move places the row as a create would: what decides is the destination, never the home the row leaves. */
describe('the placement a create and a move take', () => {
  it('refuses a move into a project the caller reads without a create grant', async () => {
    await expect(resolvePlacement(cleo, task, { projectId: p2 }, stored, { hierarchy })).rejects.toMatchObject({ status: 403, type: 'forbidden' });
  });

  it('answers a project the caller cannot read as a home that does not exist', async () => {
    await expect(resolvePlacement(cleo, task, { projectId: p3 }, stored, { hierarchy })).rejects.toMatchObject({ status: 404, type: 'not_found' });
  });

  it('places the row in a project the caller may create in', async () => {
    const { columns } = await resolvePlacement(cleo, task, { projectId: p1 }, { ...stored, id: 'task-2' }, { hierarchy });
    expect(columns).toEqual({ projectId: p1 });
  });

  // The key names the home; the scope mask decides what it may do with the product type.
  it('places a key scoped to the write of the product alone in a project its actor reads, and nowhere its actor does not', async () => {
    const { columns } = await resolvePlacement(cleoKey(['task:write']), task, { projectId: p1 }, { ...stored, id: 'task-3' }, { hierarchy });
    expect(columns).toEqual({ projectId: p1 });
    await expect(resolvePlacement(cleoKey(['task:write']), task, { projectId: p3 }, stored, { hierarchy })).rejects.toMatchObject({ status: 404 });
    await expect(resolvePlacement(cleoKey(['project:read']), task, { projectId: p1 }, stored, { hierarchy })).rejects.toMatchObject({ status: 403 });
  });
});
