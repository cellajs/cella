// review:unreviewed

import { describe, expect, expectTypeOf, it } from 'vitest';
import { createEntityHierarchy, createRoleRegistry } from '../entity-hierarchy.ts';

describe('EntityHierarchyBuilder', () => {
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
    it('throws if user() not called before build()', () => {
      expect(() => {
        createEntityHierarchy(roles).organization({ roles: roles.all }).build();
      }).toThrow('user() must be called before build()');
    });

    it('throws if organization channel is missing', () => {
      expect(() => {
        createEntityHierarchy(roles).user().build();
      }).toThrow('organization channel is required');
    });

    it('throws when a channel is declared before the organization', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .user()
          // @ts-expect-error - Testing runtime validation (no channel exists to parent under yet)
          .channel('workspace', { parent: 'organization', roles: roles.all });
      }).toThrow('references unknown parent "organization"');
    });

    it('throws when the organization is declared through channel()', () => {
      expect(() => {
        createEntityHierarchy(roles).user().organization({ roles: roles.all }).channel('organization', { parent: 'organization', roles: roles.all });
      }).toThrow('declare it with organization()');
    });

    it('throws on duplicate entity name', () => {
      expect(() => {
        createEntityHierarchy(roles).user().organization({ roles: roles.all }).organization({ roles: roles.all });
      }).toThrow('entity "organization" already defined');
    });

    it('throws on unknown parent reference', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .user()
          .organization({ roles: roles.all })
          // @ts-expect-error - Testing runtime validation
          .product('task', { parent: 'project' });
      }).toThrow('references unknown parent "project"');
    });

    it('throws if parent is not a channel entity', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .user()
          .organization({ roles: roles.all })
          .product('attachment', { parent: 'organization' })
          // @ts-expect-error - Testing runtime validation
          .product('file', { parent: 'attachment' });
      }).toThrow('must be a channel entity');
    });

    it('throws on invalid role', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .user()
          // @ts-expect-error - Testing runtime validation
          .organization({ roles: ['admin', 'superuser'] });
      }).toThrow('invalid role "superuser"');
    });

    it('throws on empty roles array', () => {
      expect(() => {
        createEntityHierarchy(roles).user().organization({ roles: [] });
      }).toThrow('must have at least one role');
    });

    it('throws if a product has no parent', () => {
      expect(() => {
        createEntityHierarchy(roles)
          .user()
          .organization({ roles: roles.all })
          // @ts-expect-error - Testing runtime validation (parent is required at the type level)
          .product('page', { parent: null });
      }).toThrow('references unknown parent "null"');
    });
  });

  describe('hierarchy queries (raak-like model)', () => {
    const hierarchy = createEntityHierarchy(roles)
      .user()
      .organization({ roles: [roles.admin, roles.member, roles.participant] })
      .channel('workspace', { parent: 'organization', roles: channelRoles })
      .channel('project', { parent: 'organization', roles: channelRoles })
      .product('task', { parent: 'project' })
      .product('label', { parent: 'project' })
      .product('attachment', { parent: 'project' })
      .build();

    it('getKind returns correct kind', () => {
      expect(hierarchy.getKind('user')).toBe('user');
      expect(hierarchy.getKind('organization')).toBe('channel');
      expect(hierarchy.getKind('task')).toBe('product');
      expect(hierarchy.getKind('unknown')).toBeUndefined();
    });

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
      expectTypeOf<ReturnType<typeof hierarchy.getRoles<'task'>>>().toEqualTypeOf<readonly ('admin' | 'member' | 'guest' | 'participant')[]>();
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

    it('hasAncestor checks ancestor chain', () => {
      expect(hierarchy.hasAncestor('task', 'project')).toBe(true);
      expect(hierarchy.hasAncestor('task', 'organization')).toBe(true);
      expect(hierarchy.hasAncestor('task', 'workspace')).toBe(false);
      expect(hierarchy.hasAncestor('attachment', 'project')).toBe(true);
      expect(hierarchy.hasAncestor('attachment', 'organization')).toBe(true);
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
        .user()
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
          .user()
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

  describe('elevatedRoles', () => {
    it('compiles channel-qualified keys from each channel elevated list', () => {
      const h = createEntityHierarchy(roles)
        .user()
        .organization({ roles: roles.all, elevated: ['admin'] })
        .channel('workspace', { parent: 'organization', roles: ['member', 'guest'], elevated: ['member'] })
        .build();
      expect(h.elevatedRoles).toEqual(new Set(['organization:admin', 'workspace:member']));
    });

    it('compiles an empty set when no channel declares elevation', () => {
      const h = createEntityHierarchy(roles).user().organization({ roles: channelRoles }).build();
      expect(h.elevatedRoles.size).toBe(0);
    });

    it('throws when an elevated role is not one of the channel roles', () => {
      expect(() =>
        createEntityHierarchy(roles)
          .user()
          .organization({ roles: ['admin'], elevated: ['owner'] as any }),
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
        const organization = createEntityHierarchy(roles).user().organization({ roles: organizationRoles, elevated });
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
      const builder = createEntityHierarchy(roles).user().organization({ roles: roles.all });
      expect(() => builder.channel('workspace', { parent: 'organization', roles: ['member'], drafts: { prepareRoles: ['admin'] as any } })).toThrow(
        'unknown prepare role',
      );
      expect(() => builder.channel('workspace', { parent: 'organization', roles: ['member'], drafts: { prepareRoles: [] } })).toThrow(
        'without prepareRoles',
      );
    });
  });
});
