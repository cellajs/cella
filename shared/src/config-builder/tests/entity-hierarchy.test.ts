// review:unreviewed

import { describe, expect, expectTypeOf, it } from 'vitest';
import { createEntityHierarchy, createRoleRegistry } from '../entity-hierarchy.ts';

describe('createEntityHierarchy', () => {
  const roles = createRoleRegistry(['admin', 'member', 'guest', 'participant'] as const);
  const channelRoles = [roles.admin, roles.member, roles.guest] as const;

  describe('createRoleRegistry', () => {
    it('creates registry with all roles and individual accessors', () => {
      expect(roles.all).toEqual(['admin', 'member', 'guest', 'participant']);
      expect(roles.admin).toBe('admin');
      expect(roles.member).toBe('member');
      expect(roles.guest).toBe('guest');
    });

    it('freezes the registry', () => {
      expect(Object.isFrozen(roles)).toBe(true);
    });
  });

  describe('builder validation', () => {
    it('declares the organization first and once: nothing else exists before it, and no second one after it', () => {
      const start = createEntityHierarchy(roles);
      // @ts-expect-error a hierarchy without an organization cannot be built
      expect(start.build).toBeUndefined();
      // @ts-expect-error no channel before the organization
      expect(start.channel).toBeUndefined();
      // @ts-expect-error no second organization
      expect(start.organization({ roles: roles.all }).organization).toBeUndefined();
    });

    it('holds `user` without a declaration, first of all types', () => {
      expect(createEntityHierarchy(roles).organization({ roles: channelRoles }).build().allTypes).toEqual(['user', 'organization']);
    });

    it('throws on a name declared before, the two built-in ones included', () => {
      const organization = createEntityHierarchy(roles).organization({ roles: channelRoles });
      expect(() => organization.channel('organization', { parent: 'organization', roles: channelRoles })).toThrow(
        'entity "organization" already defined',
      );
      expect(() => organization.product('user', { parent: 'organization' })).toThrow('entity "user" already defined');
      expect(() => organization.product('task', { parent: 'organization' }).product('task', { parent: 'organization' })).toThrow(
        'entity "task" already defined',
      );
    });

    it('throws on unknown parent reference', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .organization({ roles: roles.all })
          // @ts-expect-error - Testing runtime validation
          .product('task', { parent: 'project' });
      }).toThrow('references unknown parent "project"');
    });

    it('throws if parent is not a channel entity', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .organization({ roles: roles.all })
          .product('attachment', { parent: 'organization' })
          // @ts-expect-error - Testing runtime validation
          .product('file', { parent: 'attachment' });
      }).toThrow('must be a channel entity');
    });

    it('throws on invalid role', () => {
      expect(() => {
        createEntityHierarchy(roles)
          // @ts-expect-error - Testing runtime validation
          .organization({ roles: ['admin', 'superuser'] });
      }).toThrow('invalid role "superuser"');
    });

    it('throws on empty roles array', () => {
      expect(() => {
        createEntityHierarchy(roles).organization({ roles: [] });
      }).toThrow('must have at least one role');
    });

    it('throws if a product has no parent', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .organization({ roles: roles.all })
          // @ts-expect-error - Testing runtime validation (parent is required at the type level)
          .product('page', { parent: null });
      }).toThrow('references unknown parent "null"');
    });
  });

  describe('hierarchy queries (raak-like model)', () => {
    const hierarchy = createEntityHierarchy(roles)
      .organization({ roles: [roles.admin, roles.member, roles.participant] })
      .channel('workspace', { parent: 'organization', roles: channelRoles })
      .channel('project', { parent: 'organization', roles: channelRoles })
      .product('task', { parent: 'project' })
      .product('label', { parent: 'project' })
      .product('attachment', { parent: 'project' })
      .build();

    it('isChannel returns true only for channel entities', () => {
      expect(hierarchy.isChannel('organization')).toBe(true);
      expect(hierarchy.isChannel('project')).toBe(true);
      expect(hierarchy.isChannel('task')).toBe(false);
      expect(hierarchy.isChannel('user')).toBe(false);
    });

    it('isProduct returns true only for product entities', () => {
      expect(hierarchy.isProduct('task')).toBe(true);
      expect(hierarchy.isProduct('attachment')).toBe(true);
      expect(hierarchy.isProduct('organization')).toBe(false);
    });

    it('getRoles returns roles for channel entities', () => {
      expect(hierarchy.getRoles('organization')).toEqual(['admin', 'member', 'participant']);
      expect(hierarchy.getRoles('project')).toEqual(['admin', 'member', 'guest']);
      expect(hierarchy.getRoles('task')).toEqual([]);
      expectTypeOf(hierarchy.getRoles('organization')).toEqualTypeOf<readonly ('admin' | 'member' | 'participant')[]>();
      expectTypeOf(hierarchy.getMostPrivilegedRole('project')).toEqualTypeOf<'admin' | 'member' | 'guest'>();
      expectTypeOf(hierarchy.getRoles('task')).toEqualTypeOf<readonly never[]>();
      expectTypeOf<ReturnType<typeof hierarchy.getRoles<string>>>().toEqualTypeOf<readonly ('admin' | 'member' | 'guest' | 'participant')[]>();
    });

    it('getParent returns correct parent', () => {
      expect(hierarchy.getParent('organization')).toBe(null);
      expect(hierarchy.getParent('workspace')).toBe('organization');
      expect(hierarchy.getParent('project')).toBe('organization');
      expect(hierarchy.getParent('task')).toBe('project');
      expect(hierarchy.getParent('label')).toBe('project');
      expect(hierarchy.getParent('attachment')).toBe('project');
      expect(hierarchy.getParent('user')).toBe(null);
    });

    it('getOrderedAncestors returns ancestors most-specific first', () => {
      expect(hierarchy.getOrderedAncestors('task')).toEqual(['project', 'organization']);
      expect(hierarchy.getOrderedAncestors('label')).toEqual(['project', 'organization']);
      expect(hierarchy.getOrderedAncestors('attachment')).toEqual(['project', 'organization']);
      expect(hierarchy.getOrderedAncestors('workspace')).toEqual(['organization']);
      expect(hierarchy.getOrderedAncestors('project')).toEqual(['organization']);
      expect(hierarchy.getOrderedAncestors('organization')).toEqual([]);
    });

    it('channelTypes and productTypes are correct', () => {
      expect(hierarchy.channelTypes).toContain('organization');
      expect(hierarchy.channelTypes).toContain('workspace');
      expect(hierarchy.channelTypes).toContain('project');
      expect(hierarchy.productTypes).toContain('task');
      expect(hierarchy.productTypes).toContain('label');
      expect(hierarchy.productTypes).toContain('attachment');
    });

    it('allTypes includes all entities', () => {
      expect(hierarchy.allTypes).toContain('user');
      expect(hierarchy.allTypes).toContain('organization');
      expect(hierarchy.allTypes).toContain('project');
      expect(hierarchy.allTypes).toContain('task');
    });
  });

  describe('nullable ancestors (variable-depth rows)', () => {
    const deep = () =>
      createEntityHierarchy(roles)
        .organization({ roles: roles.all })
        .channel('course', { parent: 'organization', roles: channelRoles })
        .channel('courseSection', { parent: 'course', roles: channelRoles })
        .channel('project', { parent: 'courseSection', roles: channelRoles });

    it('exposes declared nullable ancestors via accessor and product view', () => {
      const h = deep()
        .product('item', { parent: 'project', nullableAncestors: ['project', 'courseSection'] })
        .build();
      expect(h.getNullableAncestors('item')).toEqual(['project', 'courseSection']);
      expect(h.getNullableAncestors('item')).toEqual(['project', 'courseSection']);
    });

    it('returns empty array when none declared', () => {
      const h = deep().product('item', { parent: 'project' }).build();
      expect(h.getNullableAncestors('item')).toEqual([]);
      expect(h.getNullableAncestors('course')).toEqual([]);
    });

    it('throws when a nullable ancestor is not in the ancestor chain', () => {
      expect(() =>
        createEntityHierarchy(roles)
          .organization({ roles: roles.all })
          .channel('workspace', { parent: 'organization', roles: channelRoles })
          .channel('project', { parent: 'organization', roles: channelRoles })
          .product('task', { parent: 'project', nullableAncestors: ['workspace'] }),
      ).toThrow('is not an ancestor');
    });

    it('throws when the organization is declared nullable', () => {
      expect(() => deep().product('item', { parent: 'project', nullableAncestors: ['organization'] })).toThrow('organization and must stay non-null');
    });

    it('throws on duplicate nullable ancestors', () => {
      expect(() => deep().product('item', { parent: 'project', nullableAncestors: ['project', 'project'] })).toThrow('duplicate nullableAncestor');
    });
  });

  describe('isElevated', () => {
    it('reads each channel elevated list', () => {
      const h = createEntityHierarchy(roles)
        .organization({ roles: roles.all, elevated: ['admin'] })
        .channel('workspace', { parent: 'organization', roles: ['member', 'guest'], elevated: ['member'] })
        .build();
      const elevated = h.channelTypes.flatMap((type) =>
        h
          .getRoles(type)
          .filter((role) => h.isElevated(type, role))
          .map((role) => `${type}:${role}`),
      );
      expect(elevated).toEqual(['organization:admin', 'workspace:member']);
    });

    it('elevates no role when no channel declares elevation', () => {
      const h = createEntityHierarchy(roles).organization({ roles: channelRoles }).build();
      expect(channelRoles.some((role) => h.isElevated('organization', role))).toBe(false);
    });

    it('rejects a misspelt option at compile time: it would declare nothing', () => {
      const start = createEntityHierarchy(roles);
      // @ts-expect-error `elevate` is not an option: the role would stay unelevated
      const organization = start.organization({ roles: ['admin'], elevate: ['admin'] });
      // @ts-expect-error `draft` is not an option: the product would never start as a draft
      organization.product('page', { parent: 'organization', draft: true });
    });

    it('throws when an elevated role is not one of the channel roles', () => {
      expect(() =>
        createEntityHierarchy(roles)
          // @ts-expect-error an elevated role the organization does not declare
          .organization({ roles: ['admin'], elevated: ['owner'] }),
      ).toThrow('elevates unknown role');
    });
  });

  describe('participant', () => {
    it('is the last organization role once a channel sits below it, and no role of another channel', () => {
      type Role = (typeof roles.all)[number];
      const declare = (
        organizationRoles: readonly Role[],
        { elevated = [], below }: { elevated?: readonly Role[]; below?: readonly Role[] } = {},
      ) => {
        const organization = createEntityHierarchy(roles).organization({ roles: organizationRoles, elevated });
        return () => (below ? organization.channel('workspace', { parent: 'organization', roles: below }) : organization).build();
      };

      expect(declare(channelRoles, { below: channelRoles })).toThrow('declares "participant" as its last role');
      expect(declare(['participant', 'admin'], { below: channelRoles })).toThrow('declares "participant" as its last role');
      expect(declare(['participant'], { below: channelRoles })).toThrow('declares only "participant"');
      expect(declare(roles.all)).toThrow('declares "participant" without a channel below it');
      expect(declare(roles.all, { below: roles.all })).toThrow('channel "workspace" declares "participant"');
      expect(declare(roles.all, { elevated: ['participant'], below: channelRoles })).toThrow('"participant" holds no product grants');
      expect(declare(roles.all, { below: channelRoles })).not.toThrow();
    });
  });

  describe('drafts', () => {
    it('throws when a prepare role is not one of the channel roles, or none is listed', () => {
      const builder = createEntityHierarchy(roles).organization({ roles: roles.all });
      // @ts-expect-error a prepare role the channel does not declare
      expect(() => builder.channel('workspace', { parent: 'organization', roles: ['member'], drafts: { prepareRoles: ['admin'] } })).toThrow(
        'unknown prepare role',
      );
      expect(() => builder.channel('workspace', { parent: 'organization', roles: ['member'], drafts: { prepareRoles: [] } })).toThrow(
        'without prepareRoles',
      );
    });
  });
});
