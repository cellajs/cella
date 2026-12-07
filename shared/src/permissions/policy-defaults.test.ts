import { describe, expect, it } from 'vitest';
import type { EntityActionType, EntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry } from '../config-builder/entity-hierarchy.ts';
import { configureWidePermissions, wideEntityTypes, wideHierarchy, wideMembership, wideOverrides, wideSubject } from '../testing/wide-fixture.ts';
import { getAllDecisions } from './engine/check.ts';
import { configurePermissions } from './policy-matrix.ts';
import type { PolicyCallback, PolicyCellInput } from './types.ts';

/** The wide fixture's root floor role; the callbacks below configure `wideOverrides`, not the app hierarchy. */
const memberRole = wideHierarchy.getLeastPrivilegedRole('organization');
const adminRole = wideHierarchy.getMostPrivilegedRole('organization');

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
          channels.organization[adminRole]({ create: 1, read: 'own', update: 'own', delete: 'own' });
        }
      }),
    ).not.toThrow();
  });
});

type Cells = Partial<Record<EntityActionType, PolicyCellInput>>;
const orderRoles = createRoleRegistry(['admin', 'member', 'owner'] as const);
type OrderRole = (typeof orderRoles.all)[number];

/** Loads an organization of `roles` with a channel and a product below it, `cells` of its roles keyed by entity type and role. */
const loadOrder = (
  roles: readonly OrderRole[],
  cells: Partial<Record<string, Partial<Record<OrderRole, Cells>>>>,
  elevated: readonly OrderRole[] = [],
) => {
  const hierarchy = createEntityHierarchy(orderRoles)
    .user()
    .organization({ roles, elevated })
    .channel('project', { parent: 'organization', roles: ['admin', 'member'] })
    .product('attachment', { parent: 'organization' })
    .build();
  const callback = ({ entityType, channels }: { entityType: string; channels: Record<'organization', Record<string, (cells: Cells) => void>> }) => {
    for (const [role, roleCells] of Object.entries(cells[entityType] ?? {})) channels.organization[role](roleCells);
  };
  // The matrix builder is typed by the app's entities and roles; the fixture vocabulary is cast to them.
  return () => configurePermissions(hierarchy.allTypes as unknown as readonly EntityType[], callback as unknown as PolicyCallback, { hierarchy });
};

const manages: Cells = { read: 1, update: 1, delete: 1 };

describe('a role order the cells contradict', () => {
  it.each([
    {
      order: 'reversed',
      load: loadOrder(['member', 'admin'], { organization: { admin: manages, member: { read: 1 } } }),
      refusal: `"organization.admin" holds update: 1 on 'organization', which "organization.member", declared before it, lacks`,
    },
    {
      order: 'an owner appended to the registry',
      load: loadOrder(orderRoles.all, { organization: { admin: manages, member: { read: 1 }, owner: manages } }),
      refusal: `"organization.owner" holds update: 1 on 'organization', which "organization.member", declared before it, lacks`,
    },
    {
      order: 'an elevated role after one that is not',
      load: loadOrder(['admin', 'member'], {}, ['member']),
      refusal: `"organization.member" is elevated but declared after "organization.admin"`,
    },
    {
      order: 'a least role with a product cell another role lacks',
      load: loadOrder(['admin', 'member'], { attachment: { admin: { read: 1 }, member: { create: 1, read: 1 } } }),
      refusal: `"organization.member" is the channel's least role, which every inviter may hand out, and holds create: 1 on 'attachment'`,
    },
    {
      order: 'a middle role with a product cell the first lacks (loads)',
      load: loadOrder(orderRoles.all, { attachment: { admin: { read: 1 }, member: { create: 1, read: 1 }, owner: { read: 1 } } }),
      refusal: null,
    },
  ])('$order', ({ load, refusal }) => {
    if (refusal === null) expect(load).not.toThrow();
    else expect(load).toThrow(refusal);
  });
});

describe('a channel managed from above', () => {
  it('is refused to a role that is not elevated, which would hand out every role of the channel', () => {
    const renames = { project: { admin: manages, member: { read: 1, update: 'own' } } } as const;
    expect(loadOrder(['admin', 'member'], renames, ['admin'])).toThrow(
      `"organization.member" holds update: "own" on 'project', a channel below its own, and is not elevated`,
    );
    expect(loadOrder(['admin', 'member'], { project: { admin: manages, member: { read: 1 } } }, ['admin'])).not.toThrow();
  });
});
