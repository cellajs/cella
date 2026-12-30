// review:unreviewed

import { type ChannelEntityType, type EntityRole, hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import { existingRowColumns } from '../../testing/existing-row-columns.ts';
import { appRules } from '../check-access.ts';
import { configurePermissions } from '../policy-matrix.ts';
import { getDecision } from './check.ts';
import type { PermissionRules, RowToCheck } from './types.ts';

/** The organization's roles but `participant`, whose cell the template sets: apps with other role names run this file unchanged. */
const [adminRole, ...plainRoles] = hierarchy.getInviteRoles('organization');
const memberRole = plainRoles.at(-1) ?? adminRole;

interface TestMembership {
  id: string;
  channelType: ChannelEntityType;
  channelId: string;
  userId: string;
  role: EntityRole;
  displayOrder: number;
  muted: boolean;
  hidden: boolean;
  organizationId: string;
  workspaceId: string | null;
  projectId: string | null;
}

const { policyMatrix } = configurePermissions(hierarchy.allTypes, ({ entityType, channels }) => {
  switch (entityType) {
    case 'organization':
      channels.organization[adminRole]({ create: 1, read: 1, update: 1, delete: 1 });
      for (const role of plainRoles) channels.organization[role]({ create: 0, read: 1, update: 0, delete: 0 });
      break;
    case 'attachment':
      channels.organization[adminRole]({ create: 1, read: 1, update: 1, delete: 1 });
      for (const role of plainRoles) channels.organization[role]({ create: 1, read: 1, update: 0, delete: 0 });
      break;
  }
});
const rules: PermissionRules = { ...appRules, policyMatrix };

const createMemberships = (count: number): TestMembership[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `mem${i}`,
    channelType: 'organization' as const,
    channelId: `org${i}`,
    userId: `user${i}`,
    organizationId: `org${i}`,
    role: i % 3 === 0 ? adminRole : memberRole,
    displayOrder: 0,
    muted: false,
    hidden: false,
    workspaceId: null,
    projectId: null,
  }));

const createRows = (count: number): RowToCheck[] =>
  Array.from({ length: count }, (_, i) => ({
    entityType: 'attachment' as const,
    id: `attachment${i}`,
    createdBy: null,
    channelIds: { organization: `org${i % 20}` },
    fields: existingRowColumns('attachment'),
  }));

function measureAverage(fn: () => void, runs = 10): number {
  for (let i = 0; i < 3; i++) fn();

  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }

  return times.reduce((a, b) => a + b, 0) / times.length;
}

describe('Permission batch performance', () => {
  const bindings = createMemberships(50);
  const rows = createRows(100);

  it('repeated single checks on a stable array reuse the membership index (memoized)', () => {
    const warmTime = measureAverage(() => {
      for (const row of rows) getDecision(rules, { actorId: 'user0', bindings, scopes: null }, row);
    });

    // A fresh array each call misses the index memo, which is keyed by array identity.
    const coldTime = measureAverage(() => {
      for (const row of rows) getDecision(rules, { actorId: 'user0', bindings: createMemberships(50), scopes: null }, row);
    });

    const speedup = coldTime / warmTime;
    console.info(`  Warm (stable array): ${warmTime.toFixed(2)}ms, Cold (fresh array/call): ${coldTime.toFixed(2)}ms (${speedup.toFixed(1)}x)`);

    expect(speedup).toBeGreaterThan(1.5);
  });
});
