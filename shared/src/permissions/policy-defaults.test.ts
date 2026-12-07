import { describe, expect, it } from 'vitest';
import type { EntityType } from '../../types.ts';
import { configureWidePermissions, wideEntityTypes, wideHierarchy, wideMembership, wideOverrides, wideSubject } from '../testing/wide-fixture.ts';
import { getAllDecisions } from './engine/check.ts';
import { configurePermissions } from './policy-matrix.ts';

/** The wide fixture's root floor role; the callbacks below configure `wideOverrides`, not the app hierarchy. */
const memberRole = wideHierarchy.getLeastPrivilegedRole('organization');

describe('missing policy rows', () => {
  it('denies every action instead of requiring explicit all-zero rows', () => {
    const { policyMatrix } = configurePermissions(
      wideEntityTypes as unknown as readonly EntityType[],
      ({ entityType, channels }) => {
        if (entityType === 'attachment') channels.organization.admin({ read: 1 });
      },
      wideOverrides,
    );

    const decision = getAllDecisions(
      policyMatrix,
      [wideMembership('organization', 'org1', 'member')],
      wideSubject({ entityType: 'attachment', channelIds: { organization: 'org1', project: 'project1' } }),
      { ...wideOverrides },
    );

    expect(decision.can).toEqual({ create: false, read: false, update: false, delete: false });
  });

  it('still allows membership-independent public reads without policy rows', () => {
    const { policyMatrix, publicReadGrants } = configurePermissions(
      wideEntityTypes as unknown as readonly EntityType[],
      ({ entityType, publicRead }) => {
        if (entityType === 'attachment') publicRead();
      },
      wideOverrides,
    );

    const decision = getAllDecisions(
      policyMatrix,
      [wideMembership('organization', 'org1', 'member')],
      wideSubject({
        entityType: 'attachment',
        channelIds: { organization: 'org1', project: 'project1' },
        row: { public: true },
      }),
      { ...wideOverrides, publicGrants: publicReadGrants },
    );

    expect(decision.can).toEqual({ create: false, read: true, update: false, delete: false });
  });
});

describe('a channel role set twice', () => {
  it('is refused, whichever call would win', () => {
    expect(() =>
      configureWidePermissions(({ entityType, channels }) => {
        if (entityType === 'attachment') {
          channels.organization[memberRole]({ read: 1 });
          channels.organization[memberRole]({ read: 'own' });
        }
      }),
    ).toThrow(`"organization.${memberRole}" is set twice on 'attachment'`);
  });
});

describe('row conditions on create', () => {
  const configure = configureWidePermissions;

  it("rejects create: 'own' because no row exists yet", () => {
    expect(() =>
      configure(({ entityType, channels }) => {
        if (entityType === 'attachment') channels.organization[memberRole]({ create: 'own', read: 1 });
      }),
    ).toThrow(/row condition[\s\S]*'create'[\s\S]*never match/);
  });

  it("allows 'own' on read, update and delete", () => {
    expect(() =>
      configure(({ entityType, channels }) => {
        if (entityType === 'attachment') {
          channels.organization[memberRole]({ create: 1, read: 'own', update: 'own', delete: 'own' });
        }
      }),
    ).not.toThrow();
  });
});
