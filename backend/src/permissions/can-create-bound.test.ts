// review:unreviewed

import { type Access, appConfig, type EntityActionType, hierarchy, type RowToCheck, rowToCheck } from 'shared';
import { describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';
import { requireCanCreate } from '#/permissions/can-create';

// Attachments bound to a bundle through `bundleId`: the template declares no binding, so the test adds one.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const { appRules } = await import('shared/permissions/check-access');
  const { getDecision } = await import('shared/permissions/engine/check');
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  const rules = { ...appRules, productBindings };
  const checkAccess = (access: Access, action: EntityActionType, row: RowToCheck, host: RowToCheck | null = null) => {
    const { can, membership } = getDecision(rules, access, row, host);
    return { allowed: can[action], membership };
  };
  return { ...shared, productBindingOf: (entityType: string) => shared.productBindingOf(entityType, productBindings), checkAccess };
});
vi.mock('#/permissions/archive', () => ({ requireUnarchived: () => {} }));

const admin = { id: 'mem-1', userId: 'author', channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: 'admin' };
const ctx = { var: { actor: { id: 'author', bindings: [admin], scopes: null }, organization: { id: 'org-1' } } } as unknown as ActorContext;
const atOrganization = (entityType: 'attachment' | 'bundle') =>
  Object.fromEntries(
    hierarchy
      .getOrderedAncestors(entityType)
      .filter((type) => type !== 'organization')
      .map((type) => [appConfig.entityIdColumnKeys[type], null]),
  );
const insert = (row: Record<string, unknown>) =>
  rowToCheck('attachment', {
    id: 'att-1',
    organizationId: 'org-1',
    createdBy: 'author',
    publishedAt: '2026-12-01T00:00:00.000Z',
    ...atOrganization('attachment'),
    ...row,
  });
const bundle = rowToCheck('bundle', {
  id: 'bundle-1',
  organizationId: 'org-1',
  createdBy: 'author',
  publishedAt: '2026-12-01T00:00:00.000Z',
  ...atOrganization('bundle'),
});

describe('the create of a row of a bound type', () => {
  it('is a create of an unbound row when the insert leaves the bound host column out, as the insert writes it null', () => {
    expect(() => requireCanCreate(ctx, insert({}))).not.toThrow();
  });

  it('is refused for a bound row without its host, and decided through the host it names', () => {
    expect(() => requireCanCreate(ctx, insert({ bundleId: 'bundle-1' }))).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => requireCanCreate(ctx, insert({ bundleId: 'bundle-1' }), bundle)).not.toThrow();
  });
});
