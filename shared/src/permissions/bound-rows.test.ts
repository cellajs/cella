import { describe, expect, it } from 'vitest';
import { policyMatrix } from '../../config/permissions-config.ts';
import type { ProductBinding } from '../config-builder/types.ts';
import { type Access, checkAccessBatchWithHosts, checkBoundAccess, checkBoundAccessFanout } from './check-access.ts';
import { getAllDecisions } from './engine/check.ts';
import type { AccessMembership, SubjectForPermission } from './engine/types.ts';

// The template's own matrix: admins read and write every attachment, while a bundle reads for its creator alone. A
// file bound to a bundle must then read for that creator alone, whatever the attachment cells grant.
const bindings: ProductBinding[] = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
const channelIds = { organization: 'org1' };

const member = (userId: string, role: 'admin' | 'member'): AccessMembership =>
  ({ channelType: 'organization', channelId: 'org1', organizationId: 'org1', role, userId }) as AccessMembership;
type MemberAccess = Exclude<Access, { visitor: true }>;
const access = (userId: string, role: 'admin' | 'member'): MemberAccess => ({ actorId: userId, memberships: [member(userId, role)], scopes: null });

const author = access('author', 'admin');
const otherAdmin = access('other', 'admin');
const plainMember = access('plain', 'member');
const systemAdmin: MemberAccess = { actorId: 'sys', isSystemAdmin: true, memberships: [], scopes: null };

const host = (overrides: Record<string, unknown> = {}): SubjectForPermission => ({
  entityType: 'bundle',
  id: 'b1',
  createdBy: 'author',
  channelIds,
  row: { id: 'b1', createdBy: 'author', publishedAt: '2026-12-01T00:00:00.000Z', ...overrides },
});
const file = (row: Record<string, unknown> = { bundleId: 'b1' }, createdBy = 'plain'): SubjectForPermission => ({
  entityType: 'attachment',
  id: 'a1',
  createdBy,
  channelIds,
  row: { createdBy, ...row },
});

describe('a bound row asked about directly', () => {
  it('is refused for every role, a system admin included, and for row data without the binding column or with no id in it', () => {
    for (const asked of [author, otherAdmin, plainMember, systemAdmin]) {
      const options = { productBindings: bindings, actorId: asked.actorId, isSystemAdmin: asked.isSystemAdmin };
      expect(getAllDecisions(policyMatrix, asked.memberships, file(), options).can.read).toBe(false);
      expect(getAllDecisions(policyMatrix, asked.memberships, file({}), options).can.read).toBe(false);
      expect(getAllDecisions(policyMatrix, asked.memberships, file({ bundleId: 42 }), options).can.read).toBe(false);
    }
  });

  it('is not one when it names no host, or when the subject is a row not written yet', () => {
    const options = { productBindings: bindings, actorId: 'author' };
    expect(getAllDecisions(policyMatrix, author.memberships, file({ bundleId: null }), options).can.read).toBe(true);
    expect(getAllDecisions(policyMatrix, author.memberships, { entityType: 'attachment', channelIds }, options).can.create).toBe(true);
  });
});

describe('a bound row decided through its host', () => {
  it('reads where the host reads: never through a read cell of its own type', () => {
    expect(checkBoundAccess(author, 'read', file(), host(), bindings).allowed).toBe(true);
    expect(checkBoundAccess(otherAdmin, 'read', file(), host(), bindings).allowed).toBe(false);
    expect(checkBoundAccess(plainMember, 'read', file(), host(), bindings).allowed).toBe(false);
    expect(checkBoundAccess(systemAdmin, 'read', file(), host(), bindings).allowed).toBe(true);
  });

  it('writes where the host reads and the cell of its type allows: the uploader without the host is refused', () => {
    expect(checkBoundAccess(author, 'update', file(), host(), bindings).allowed).toBe(true);
    expect(checkBoundAccess(plainMember, 'update', file(), host(), bindings).allowed).toBe(false);
  });

  it('is refused for a missing host, another host than the one it names, and a draft host of someone else', () => {
    expect(checkBoundAccess(author, 'read', file(), null, bindings).allowed).toBe(false);
    expect(checkBoundAccess(author, 'read', file({ bundleId: 'b2' }), host(), bindings).allowed).toBe(false);
    expect(checkBoundAccess(author, 'read', file(), host({ publishedAt: null, createdBy: 'other' }), bindings).allowed).toBe(false);
  });

  it('refuses a scoped key without the bound type, even where the host reads', () => {
    const scoped: Access = { ...author, scopes: ['bundle:read'] } as Access;
    expect(checkBoundAccess(scoped, 'read', file(), host(), bindings).allowed).toBe(false);
  });

  it('gives each reader of a fan-out its own answer, in any order', () => {
    expect(checkBoundAccessFanout([author, otherAdmin, plainMember], 'read', file(), host(), bindings)).toEqual([true, false, false]);
    expect(checkBoundAccessFanout([plainMember, otherAdmin, author], 'read', file(), host(), bindings)).toEqual([false, false, true]);
  });

  it('decides the bound rows of a batch through the hosts passed, and refuses one whose host is not among them', () => {
    const results = checkAccessBatchWithHosts(
      author,
      'read',
      [file(), { ...file({ bundleId: 'b9' }), id: 'a2' }],
      new Map([['b1', host()]]),
      bindings,
    );
    expect([results.get('a1')?.allowed, results.get('a2')?.allowed]).toEqual([true, false]);
  });
});
