// review:unreviewed

import type { ProductEntityType } from 'shared';
import { wideBinding, wideDraftHierarchy, wideRow } from 'shared/testing/wide-fixture';
import { describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '#/core/context';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { requireCanCreate } from '#/permissions/can-create';
import { resolveRowHome } from '#/permissions/product-home';

// Tasks live in projects, which the template's hierarchy lacks and which can be drafts: the engine decides on the wide fixture's grants.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { getDecision } = await import('shared/permissions/engine/check');
  const { configureWidePermissions, wideDraftHierarchy, wideRow } = await import('shared/testing/wide-fixture');
  const rules = configureWidePermissions(({ entityType, channels }) => {
    if (entityType === 'project') {
      channels.organization.admin({ create: 1, read: 1 });
      channels.organization.member({ create: 1, read: 1 });
      channels.project.admin({ read: 1, update: 1 });
      channels.project.member({ read: 1 });
      channels.project.guest({ read: 1 });
    }
    if (entityType === 'task') {
      channels.project.admin({ create: 1, read: 1, update: 1 });
      channels.project.member({ create: 1, read: 1, update: 1 });
      channels.project.guest({ read: 1 });
    }
  }, wideDraftHierarchy);
  const rowToCheck = (entityType: 'project' | 'task', row: Record<string, unknown> & { id: string }) => {
    const ancestors = wideDraftHierarchy.getOrderedAncestors(entityType);
    const channelIds = Object.fromEntries(ancestors.map((type) => [type, row[shared.entityIdColumnKey(type)] ?? null]));
    return wideRow({ entityType, id: row.id, fields: row, channelIds });
  };
  const checkAccess = (access: import('shared').Access, action: import('shared').EntityActionType, row: import('shared').RowToCheck) => ({
    allowed: getDecision(rules, access, row).can[action],
    membership: null,
  });
  const canDraft = (type: string) => wideDraftHierarchy.canDraft(type) || shared.hierarchy.canDraft(type);
  return { ...shared, hierarchy: { ...shared.hierarchy, canDraft }, rowToCheck, checkAccess };
});
vi.mock('#/modules/entities/entities-queries', () => ({ resolveEntity: vi.fn() }));

// The wide fixture's types are typed apart from the app's config.
const task = 'task' as unknown as ProductEntityType;
const hierarchy = wideDraftHierarchy;

const org = 'org-1';
const [p1, p2, p3] = ['project-1', 'project-2', 'project-3'];
const projects = new Map([p1, p2, p3].map((id) => [id, { id, entityType: 'project', organizationId: org, publishedAt: '2026-01-01T00:00:00.000Z' }]));
// The wide fixture's `project` is no entity type of this app: no model of its tables fits the row.
vi.mocked(resolveEntity).mockImplementation(async (_ctx, { identifier }) => projects.get(identifier) as never);

const cleo = {
  var: {
    db: {},
    organization: { id: org },
    organizationId: org,
    actor: { id: 'cleo', bindings: [wideBinding('project', p1, 'member'), wideBinding('project', p2, 'guest')], scopes: null },
    archivedChannelIds: new Set<string>(),
  },
} as unknown as OrgContext;

const cleoKey = (scopes: string[]) => ({ ...cleo, var: { ...cleo.var, actor: { ...cleo.var.actor, scopes } } }) as OrgContext;

/** Her task in P1, which she may update there. */
const stored = { id: 'task-1', organizationId: org, projectId: p1, createdBy: 'cleo' };

/** A move places the row as a create would: what decides is the destination, never the home the row leaves. */
describe('the home a create and a move take', () => {
  it('rejects a move into a project the caller reads without a create grant', async () => {
    await expect(resolveRowHome(cleo, task, { projectId: p2 }, stored, { hierarchy })).rejects.toMatchObject({ status: 403, type: 'forbidden' });
  });

  it('treats a project the caller cannot read as a home that does not exist', async () => {
    await expect(resolveRowHome(cleo, task, { projectId: p3 }, stored, { hierarchy })).rejects.toMatchObject({ status: 404, type: 'not_found' });
  });

  it('places the row in a project the caller may create in', async () => {
    const { columns } = await resolveRowHome(cleo, task, { projectId: p1 }, { ...stored, id: 'task-2' }, { hierarchy });
    expect(columns).toEqual({ projectId: p1 });
  });

  // The key identifies the home; the scope mask decides what it may do with the product type.
  it('places a key scoped to the write of the product alone in a project its actor reads, and nowhere its actor does not', async () => {
    const { columns } = await resolveRowHome(cleoKey(['task:write']), task, { projectId: p1 }, { ...stored, id: 'task-3' }, { hierarchy });
    expect(columns).toEqual({ projectId: p1 });
    await expect(resolveRowHome(cleoKey(['task:write']), task, { projectId: p3 }, stored, { hierarchy })).rejects.toMatchObject({ status: 404 });
    await expect(resolveRowHome(cleoKey(['project:read']), task, { projectId: p1 }, stored, { hierarchy })).rejects.toMatchObject({ status: 403 });
  });
});

describe('the create of a channel whose type declares drafts', () => {
  // The placement is all a channel create knows: `rowToCheckFrom(type, { organizationId })` gives a row without `fields`.
  const project = wideRow({ entityType: 'project', id: 'project-4', channelIds: { organization: org } });
  const bindings = [wideBinding('organization', org, 'member')];
  const member = { ...cleo, var: { ...cleo.var, actor: { ...cleo.var.actor, bindings } } } as OrgContext;

  it('decides on the grants for a row without fields', () => {
    expect(() => requireCanCreate(member, project)).not.toThrow();
    expect(() => requireCanCreate(cleo, project)).toThrow(expect.objectContaining({ status: 403, type: 'forbidden' }));
  });
});
