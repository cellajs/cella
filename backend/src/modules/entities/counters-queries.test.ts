// review:unreviewed

import { createEntityHierarchy, createRoleRegistry, hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';

// Counter recovery and CDC must use the same deepest non-null ancestor.
describe('homeIdSql', () => {
  it('two-level hierarchy: a product whose parent is never null groups by that column alone', () => {
    const roles = createRoleRegistry(['admin', 'member', 'participant'] as const);
    const h = createEntityHierarchy(roles)
      .user()
      .organization({ roles: roles.all })
      .channel('project', { parent: 'organization', roles: [roles.admin, roles.member] })
      .product('task', { parent: 'project' })
      .build();

    expect(h.homeIdSql('task', 't')).toBe('t.project_id');
  });

  it('organization has no grouping expression (it is present in every hierarchy)', () => {
    expect(hierarchy.homeIdSql('organization', 't')).toBeNull();
  });

  it('deep hierarchy: a product coalesces up to its first ancestor that is never null, a channel all of them', () => {
    const roles = createRoleRegistry(['admin', 'member', 'participant'] as const);
    const h = createEntityHierarchy(roles)
      .user()
      .organization({ roles: roles.all })
      .channel('course', { parent: 'organization', roles: [roles.admin, roles.member] })
      .channel('courseSection', { parent: 'course', roles: [roles.admin, roles.member] })
      .channel('project', { parent: 'courseSection', roles: [roles.admin, roles.member] })
      .product('item', { parent: 'project', nullableAncestors: ['project', 'courseSection'] })
      .build();

    expect(h.homeIdSql('item', 't')).toBe('COALESCE(t.project_id, t.course_section_id, t.course_id)');
    // A channel's ancestor columns may be null without the hierarchy saying so: all of them stay in.
    expect(h.homeIdSql('project', 't')).toBe('COALESCE(t.course_section_id, t.course_id, t.organization_id)');
  });
});
