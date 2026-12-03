import { type Access, appConfig, buildSubjectFromEntity, type EntityActionType, hierarchy, type SubjectForPermission } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { canCreateEntity } from '#/permissions/can-create';

// Attachments bound to a bundle through `bundleId`: the template declares no binding, so the test adds one.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  return {
    ...shared,
    bindingOf: (entityType: string) => shared.bindingOf(entityType, productBindings),
    checkAccess: (access: Access, action: EntityActionType, subject: SubjectForPermission, host?: SubjectForPermission | null) =>
      shared.checkAccess(access, action, subject, host, productBindings),
  };
});
vi.mock('#/permissions/archive', () => ({ assertNotArchived: () => {} }));

const admin = { id: 'mem-1', userId: 'author', channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: 'admin' };
const ctx = { var: { actor: { id: 'author', bindings: [admin], scopes: null }, organization: { id: 'org-1' } } } as unknown as ActorContext;
// Both rows are homed at the organization, and name the deeper channels an app may home them in as null.
const atOrganization = (entityType: 'attachment' | 'bundle') =>
  Object.fromEntries(
    hierarchy
      .getOrderedAncestors(entityType)
      .filter((type) => type !== 'organization')
      .map((type) => [appConfig.entityIdColumnKeys[type], null]),
  );
const insert = (row: Record<string, unknown>) =>
  buildSubjectFromEntity('attachment', { id: 'att-1', organizationId: 'org-1', createdBy: 'author', ...atOrganization('attachment'), ...row });
const bundle = buildSubjectFromEntity('bundle', {
  id: 'bundle-1',
  organizationId: 'org-1',
  createdBy: 'author',
  publishedAt: '2026-12-01T00:00:00.000Z',
  ...atOrganization('bundle'),
});

describe('the create of a row of a bound type', () => {
  it('is a create of an unbound row when the insert leaves the binding column out, as the insert writes it null', () => {
    expect(() => canCreateEntity(ctx, insert({}))).not.toThrow();
  });

  it('is refused for a bound row without its host, and decided through the host it names', () => {
    expect(() => canCreateEntity(ctx, insert({ bundleId: 'bundle-1' }))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => canCreateEntity(ctx, insert({ bundleId: 'bundle-1' }), bundle)).not.toThrow();
  });
});
