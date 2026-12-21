// review:unreviewed

import { describe, expect, it } from 'vitest';
import { hierarchy } from '../../config/hierarchy-config.ts';
import { appRules } from './check-access.ts';
import { getDecision, getDecisionsForAccesses, getDecisionsPerRow } from './engine/check.ts';
import type { Access, Binding, PermissionRules, RowToCheck } from './engine/types.ts';

// Any admin reads an attachment, only the creator reads a bundle: a bound file reads for the bundle's creator alone.
const rules: PermissionRules = {
  ...appRules,
  productBindings: [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }],
};
const reads = (access: Access, row: RowToCheck, host: RowToCheck | null = null) => getDecision(rules, access, row, host).can.read;
const channelIds = { organization: 'org1' };

const memberRole = hierarchy.getLeastPrivilegedRole('organization');
type OrganizationRole = 'admin' | typeof memberRole;

const member = (userId: string, role: OrganizationRole): Binding & { organizationId: string; userId: string } => ({
  channelType: 'organization',
  channelId: 'org1',
  organizationId: 'org1',
  role,
  userId,
});
type MemberAccess = Exclude<Access, { visitor: true }>;
const access = (userId: string, role: OrganizationRole): MemberAccess => ({ actorId: userId, bindings: [member(userId, role)], scopes: null });

const author = access('author', 'admin');
const otherAdmin = access('other', 'admin');
const plainMember = access('plain', memberRole);

const host = (overrides: Record<string, unknown> = {}): RowToCheck => ({
  entityType: 'bundle',
  id: 'b1',
  createdBy: 'author',
  channelIds,
  fields: { id: 'b1', createdBy: 'author', publishedAt: '2026-12-01T00:00:00.000Z', ...overrides },
});
const file = (row: Record<string, unknown> = { bundleId: 'b1' }, createdBy = 'plain'): RowToCheck => ({
  entityType: 'attachment',
  id: 'a1',
  createdBy,
  channelIds,
  fields: { createdBy, publishedAt: '2026-12-01T00:00:00.000Z', ...row },
});

describe('a bound row asked about directly', () => {
  it('is refused for every role, and for row data without the bound host column or with no id in it', () => {
    for (const asked of [author, otherAdmin, plainMember]) {
      expect(reads(asked, file())).toBe(false);
      expect(reads(asked, file({}))).toBe(false);
      expect(reads(asked, file({ bundleId: 42 }))).toBe(false);
    }
  });

  it('is not one when it names no host, or when the row is not written yet', () => {
    expect(reads(author, file({ bundleId: null }))).toBe(true);
    expect(getDecision(rules, author, { entityType: 'attachment', channelIds }).can.create).toBe(true);
  });
});

describe('a bound row decided through its host', () => {
  it('reads where the host reads: never through a read cell of its own type', () => {
    expect(reads(author, file(), host())).toBe(true);
    expect(reads(otherAdmin, file(), host())).toBe(false);
    expect(reads(plainMember, file(), host())).toBe(false);
  });

  it('writes where the host reads and the cell of its type allows: the uploader without the host is refused', () => {
    expect(getDecision(rules, author, file(), host()).can.update).toBe(true);
    expect(getDecision(rules, plainMember, file(), host()).can.update).toBe(false);
  });

  it('is refused for a missing host and another host than the one it names', () => {
    expect(reads(author, file(), null)).toBe(false);
    expect(reads(author, file({ bundleId: 'b2' }), host())).toBe(false);
  });

  it('refuses a scoped key without the bound type, even where the host reads', () => {
    const scoped: Access = { ...author, scopes: ['bundle:read'] };
    expect(reads(scoped, file(), host())).toBe(false);
  });

  it('gives each reader of a fan-out its own answer, in any order', () => {
    const readers = (accesses: Access[]) => getDecisionsForAccesses(rules, accesses, file(), host()).map((can) => can.read);
    expect(readers([author, otherAdmin, plainMember])).toEqual([true, false, false]);
    expect(readers([plainMember, otherAdmin, author])).toEqual([false, false, true]);
  });

  it('decides the bound rows of a batch through the hosts passed, and refuses one whose host is not among them', () => {
    const decisions = getDecisionsPerRow(rules, author, [file(), { ...file({ bundleId: 'b9' }), id: 'a2' }], new Map([['b1', host()]]));
    expect(decisions.map(({ can }) => can.read)).toEqual([true, false]);
  });
});
