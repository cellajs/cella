import { describe, expect, it } from 'vitest';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import {
  configureWidePermissions,
  makeWideHierarchy,
  type WideChannelType,
  type WideProductType,
  type WideRole,
  wideMembership,
  wideOverrides,
  wideRoles,
  wideSubject,
} from '../../testing/wide-fixture.ts';
import { getAllDecisions } from './check.ts';
import { type EngineAccess, getDecisionsForAccesses } from './resolve-access.ts';
import type { AccessMembership, SubjectForPermission } from './types.ts';

/**
 * The guarantee that lets `checkAccess` group accesses into classes: for every access the batch
 * decision equals the mapped single decision, over policies the template never ships. It lives
 * here because only the engine's own tests can inject synthetic policies.
 */
const orgs = ['org1', 'org2'];
const projects = ['proj1', 'proj2', 'proj3'];
const workspaces = ['ws1', 'ws2'];
const users = ['user1', 'user2', 'user3', 'user4'];

interface PolicyScenario {
  name: string;
  result: ReturnType<typeof configureWidePermissions>;
  hierarchy: EntityHierarchy;
}

// Organization admins manage projects from above, which only an elevated role may.
const ownConditionalHierarchy = makeWideHierarchy({ organization: ['admin'] });

const scenarios: PolicyScenario[] = [
  {
    name: 'role-only grants',
    result: configureWidePermissions(({ entityType, channels }) => {
      switch (entityType) {
        case 'organization':
          channels.organization.admin({ read: 1, update: 1, delete: 1 });
          channels.organization.member({ read: 1 });
          break;
        case 'task':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 1 });
          channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.member({ create: 1, read: 1, update: 1 });
          channels.project.guest({ read: 1 });
          break;
        case 'attachment':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 1 });
          break;
      }
    }),
    hierarchy: makeWideHierarchy({ organization: ['admin', 'member'], workspace: wideRoles.all, project: wideRoles.all }),
  },
  {
    name: 'own-conditional grants',
    result: configureWidePermissions(({ entityType, channels }) => {
      switch (entityType) {
        case 'organization':
          channels.organization.admin({ read: 1, update: 1, delete: 1 });
          channels.organization.member({ read: 1 });
          break;
        case 'project':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ read: 1 });
          channels.project.admin({ read: 1, update: 1, delete: 1 });
          channels.project.member({ read: 1, update: 'own' });
          channels.project.guest({ read: 'own' });
          break;
        case 'task':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.member({ create: 1, read: 'own', update: 'own', delete: 'own' });
          channels.project.guest({ read: 'own' });
          break;
      }
    }, ownConditionalHierarchy),
    hierarchy: ownConditionalHierarchy,
  },
  {
    name: 'visitor view + elevated roles',
    result: configureWidePermissions(({ entityType, channels, visitorView }) => {
      switch (entityType) {
        case 'organization':
          channels.organization.admin({ read: 1, update: 1, delete: 1 });
          channels.organization.member({ read: 1 });
          break;
        case 'attachment':
          visitorView();
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 1 });
          channels.project.member({ create: 1, read: 1, update: 'own' });
          break;
        case 'label':
          channels.organization.admin({ read: 1 });
          channels.organization.member({ read: 1 });
          channels.project.admin({ read: 1 });
          channels.project.member({ read: 1 });
          channels.project.guest({ read: 1 });
          break;
      }
    }),
    hierarchy: makeWideHierarchy({ organization: ['admin'], workspace: ['admin'], project: ['admin'] }),
  },
];

/** Deterministic PRNG so a failure reproduces from the printed seed. */
const mulberry32 = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const makeRandomizer = (seed: number) => {
  const random = mulberry32(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];

  const randomSubject = (): SubjectForPermission => {
    const productTypes: WideProductType[] = ['task', 'label', 'attachment'];
    const channelTypes: WideChannelType[] = ['organization', 'workspace', 'project'];
    const organization = pick(orgs);
    const createdBy = random() < 0.3 ? null : pick(users);
    const row = { createdBy, ...(random() < 0.3 ? { shareCode: 'code-1', shareEndsAt: null, deletedAt: null } : {}) };

    if (random() < 0.6) {
      return wideSubject({
        entityType: pick(productTypes),
        id: `subject-${Math.floor(random() * 1e9)}`,
        createdBy,
        channelIds: { organization, project: random() < 0.7 ? pick(projects) : null },
        row,
      });
    }
    const channelType = pick(channelTypes);
    return wideSubject({
      entityType: channelType,
      id: channelType === 'organization' ? organization : channelType === 'project' ? pick(projects) : pick(workspaces),
      createdBy,
      channelIds: channelType === 'organization' ? {} : { organization },
      row,
    });
  };

  const randomAccess = (): EngineAccess => {
    if (random() < 0.08) return { memberships: [], ...(random() < 0.5 && { shareCode: 'code-1' }) }; // anonymous
    const roles: WideRole[] = ['admin', 'member', 'guest'];
    const membershipCount = Math.floor(random() * 4);
    const memberships: AccessMembership[] = Array.from({ length: membershipCount }, () => {
      const kind = random();
      if (kind < 0.5) return wideMembership('organization', pick(orgs), pick(['admin', 'member'] as WideRole[]));
      if (kind < 0.85) return wideMembership('project', pick(projects), pick(roles));
      return wideMembership('workspace', pick(workspaces), pick(roles));
    });
    return { memberships, actorId: pick(users), isSystemAdmin: random() < 0.05 };
  };

  return { random, pick, randomSubject, randomAccess };
};

describe('getDecisionsForAccesses ≍ mapped getAllDecisions', () => {
  for (const scenario of scenarios) {
    it(`agrees on can for every access: ${scenario.name}`, () => {
      const SEED = 0xacce55;
      const { randomSubject, randomAccess } = makeRandomizer(SEED);
      const { policyMatrix, visitorViews } = scenario.result;
      const baseOptions = { hierarchy: scenario.hierarchy, visitorViews };

      for (let iteration = 0; iteration < 150; iteration++) {
        const subject = randomSubject();
        const accesses = Array.from({ length: 40 }, randomAccess);

        const batch = getDecisionsForAccesses(policyMatrix, accesses, subject, baseOptions);

        for (const [index, access] of accesses.entries()) {
          const single = getAllDecisions(policyMatrix, access.memberships, subject, {
            ...baseOptions,
            actorId: access.actorId,
            isSystemAdmin: access.isSystemAdmin,
            shareCode: access.shareCode,
          });
          const label = `seed=0x${SEED.toString(16)} scenario=${scenario.name} iteration=${iteration} access=${index}`;
          expect(batch[index], label).toEqual(single.can);
        }
      }
    });
  }
});

describe('getDecisionsForAccesses: invalid memberships', () => {
  const { policyMatrix } = scenarios[0].result;
  const subject = wideSubject({ entityType: 'task', id: 'task-x', channelIds: { organization: 'org1', project: 'proj1' }, row: { createdBy: null } });
  const valid: EngineAccess = { memberships: [wideMembership('project', 'proj1', 'member')], actorId: 'user1' };
  const invalid: EngineAccess = {
    memberships: [
      wideMembership('project', 'proj1', 'member'),
      { channelType: 'project', channelId: '', role: 'member' } as unknown as AccessMembership,
    ],
    actorId: 'user2',
  };

  it('fail-closes just the invalid access, order-independent', () => {
    // invalid FIRST: a shared class would cache its deny onto the valid access
    const decisions = getDecisionsForAccesses(policyMatrix, [invalid, valid], subject, { ...wideOverrides });
    expect(decisions[0].read).toBe(false);
    expect(decisions[1].read).toBe(true);
  });
});
