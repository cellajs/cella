// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { EntityActionType, EntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry, participantRole } from '../config-builder/entity-hierarchy.ts';
import { configureDeepPermissions } from '../testing/deep-fixture.ts';
import { configureWidePermissions, wideBinding, wideRow } from '../testing/wide-fixture.ts';
import { getDecision } from './engine/check.ts';
import { configurePermissions } from './policy-matrix.ts';
import type { PolicyCallback, PolicyCellInput } from './types.ts';

const memberRole = 'member';
const adminRole = 'admin';

describe('missing policy rows', () => {
  it('denies every action instead of requiring explicit all-zero rows', () => {
    const rules = configureWidePermissions(({ entityType, channels }) => {
      if (entityType === 'attachment') channels.organization.admin({ read: 1 });
    });

    const decision = getDecision(
      rules,
      { actorId: 'user-1', bindings: [wideBinding('organization', 'org1', 'member')], scopes: null },
      wideRow({ entityType: 'attachment', channelIds: { organization: 'org1', project: 'project1' } }),
    );

    expect(decision.can).toEqual({ create: false, read: false, update: false, delete: false });
  });
});

describe('a channel role set twice', () => {
  it('is rejected, whichever call would win', () => {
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
const orderRoles = createRoleRegistry(['admin', 'member', 'owner', 'participant'] as const);
type OrderRole = Exclude<(typeof orderRoles.all)[number], 'participant'>;

/** Without `channelBelow`, no project channel below the organization, whose roles then end in `roles` alone. */
const loadOrder = (
  roles: readonly OrderRole[],
  cells: Partial<Record<string, Partial<Record<OrderRole, Cells>>>>,
  { elevated = [], channelBelow = true }: { elevated?: readonly OrderRole[]; channelBelow?: boolean } = {},
) => {
  const builder = createEntityHierarchy(orderRoles).user();
  const hierarchy = channelBelow
    ? builder
        .organization({ roles: [...roles, 'participant'], elevated })
        .channel('project', { parent: 'organization', roles: ['admin', 'member'] })
        .product('attachment', { parent: 'organization' })
        .build()
    : builder.organization({ roles, elevated }).product('attachment', { parent: 'organization' }).build();
  const callback = ({ entityType, channels }: { entityType: string; channels: Record<'organization', Record<string, (cells: Cells) => void>> }) => {
    for (const [role, roleCells] of Object.entries(cells[entityType] ?? {})) channels.organization[role](roleCells);
  };
  // The matrix builder is typed by the app's entities and roles; the fixture vocabulary is cast to them.
  return () => configurePermissions(hierarchy.allTypes as unknown as readonly EntityType[], callback as unknown as PolicyCallback, hierarchy);
};

const manages: Cells = { read: 1, update: 1, delete: 1 };

describe('a role rank the cells contradict', () => {
  it.each([
    {
      order: 'reversed',
      load: loadOrder(['member', 'admin'], { organization: { admin: manages, member: { read: 1 } } }),
      rejection: `"organization.admin" holds update: 1 on 'organization', which "organization.member", declared before it, lacks`,
    },
    {
      order: 'an owner appended to the registry',
      load: loadOrder(['admin', 'member', 'owner'], { organization: { admin: manages, member: { read: 1 }, owner: manages } }),
      rejection: `"organization.owner" holds update: 1 on 'organization', which "organization.member", declared before it, lacks`,
    },
    {
      order: 'an elevated role after one that is not',
      load: loadOrder(['admin', 'member'], {}, { elevated: ['member'] }),
      rejection: `"organization.member" is elevated but declared after "organization.admin"`,
    },
    {
      order: 'a least role with a product cell another role lacks',
      load: loadOrder(['admin', 'member'], { attachment: { admin: { read: 1 }, member: { create: 1, read: 1 } } }, { channelBelow: false }),
      rejection: `"organization.member" is the channel's least role, which every inviter may hand out, and holds create: 1 on 'attachment'`,
    },
    {
      order: 'a middle role with a product cell the first lacks (loads)',
      load: loadOrder(['admin', 'member', 'owner'], { attachment: { admin: { read: 1 }, member: { create: 1, read: 1 }, owner: { read: 1 } } }),
      rejection: null,
    },
  ])('$order', ({ load, rejection }) => {
    if (rejection === null) expect(load).not.toThrow();
    else expect(load).toThrow(rejection);
  });
});

describe('a channel managed from above', () => {
  it('is rejected for a role that is not elevated, which would hand out every role of the channel', () => {
    const renames = { project: { admin: manages, member: { read: 1, update: 'own' } } } as const;
    expect(loadOrder(['admin', 'member'], renames, { elevated: ['admin'] })).toThrow(
      `"organization.member" holds update: "own" on 'project', a channel below its own, and is not elevated`,
    );
    expect(loadOrder(['admin', 'member'], { project: { admin: manages, member: { read: 1 } } }, { elevated: ['admin'] })).not.toThrow();
  });
});

describe('the participant', () => {
  it('reads the organization and nothing else, a cell the template sets and an app row may not', () => {
    const { policyMatrix } = configureDeepPermissions(({ entityType, channels }) => {
      if (entityType !== 'organization') return;
      channels.organization.admin({ read: 1, update: 1 });
      channels.organization.member({ read: 1 });
    });
    const participant: string = participantRole;
    const rows = Object.entries(policyMatrix).flatMap(([entityType, entries = []]) =>
      entries.filter(({ role }) => role === participant).map(({ channelType, permissions }) => ({ entityType, channelType, permissions })),
    );
    expect(rows).toEqual([{ entityType: 'organization', channelType: 'organization', permissions: { create: 0, read: 1, update: 0, delete: 0 } }]);

    expect(() =>
      configureDeepPermissions(({ entityType, channels }) => {
        if (entityType === 'item') channels.organization.participant({ read: 1 });
      }),
    ).toThrow(`"organization.participant" is set on 'item'. The template sets its cells`);
  });
});
