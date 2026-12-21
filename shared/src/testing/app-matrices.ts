// review:unreviewed

import type { EntityType } from '../../types.ts';
import { createEntityHierarchy, createRoleRegistry, type EntityHierarchy } from '../config-builder/entity-hierarchy.ts';
import { configurePermissions, type PermissionRules, type PolicyCallback, type RowToCheck } from '../permissions/index.ts';
import type { TestCells } from './policies.ts';

// Hierarchies copied from apps: only such hierarchies produce in-between, home-only and conditional read grants.

type Channels<C extends string, R extends string> = Record<C, Record<R, (cells: TestCells) => void>>;
type MatrixCallback<C extends string, R extends string> = (config: { entityType: string; channels: Channels<C, R>; visitorView: () => void }) => void;

/** A hierarchy with its policy matrix and visitor views, as the rules the engine decides from. */
export interface MatrixFixture {
  name: string;
  rules: PermissionRules;
}

const rulesOver = <C extends string, R extends string>(hierarchy: EntityHierarchy, callback: MatrixCallback<C, R>): PermissionRules => ({
  // The matrix builder is typed by the template's entities and roles; the fixture vocabulary is cast to them.
  ...configurePermissions(hierarchy.allTypes as unknown as readonly EntityType[], callback as unknown as PolicyCallback, hierarchy),
  hierarchy,
  productBindings: [],
});

/** A row of a fixture's hierarchy as the engine checks it; cast: the fixture's types are not the app's. */
export const matrixRow = (input: {
  entityType: string;
  id: string;
  createdBy: string | null;
  channelIds: Record<string, string | null>;
  fields: Record<string, unknown>;
}): RowToCheck => ({ ...input }) as RowToCheck;

const projectsRoles = createRoleRegistry(['admin', 'member', 'guest'] as const);

/** Workspaces and projects side by side under the organization; only organization admins are elevated. */
export const projectsMatrixFixture: MatrixFixture = (() => {
  const hierarchy = createEntityHierarchy(projectsRoles)
    .user()
    .organization({ roles: ['admin', 'member'], elevated: ['admin'], broughtAlongRole: 'member' })
    .channel('workspace', { parent: 'organization', roles: projectsRoles.all })
    .channel('project', { parent: 'organization', roles: projectsRoles.all })
    .product('task', { parent: 'project' })
    .product('label', { parent: 'project' })
    .product('attachment', { parent: 'project' })
    .build();

  const rules = rulesOver<'organization' | 'workspace' | 'project', 'admin' | 'member' | 'guest'>(
    hierarchy,
    ({ entityType, channels, visitorView }) => {
      switch (entityType) {
        case 'organization':
          channels.organization.admin({ read: 1, update: 1, delete: 1 });
          channels.organization.member({ read: 1, update: 0, delete: 0 });
          break;
        case 'workspace':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 1, update: 0, delete: 0 });
          channels.workspace.admin({ read: 1, update: 1, delete: 1 });
          channels.workspace.member({ read: 1, update: 0, delete: 0 });
          channels.workspace.guest({ read: 0, update: 0, delete: 0 });
          break;
        case 'project':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 1, update: 0, delete: 0 });
          channels.project.admin({ read: 1, update: 1, delete: 1 });
          channels.project.member({ read: 1, update: 0, delete: 0 });
          channels.project.guest({ read: 1, update: 0, delete: 0 });
          break;
        case 'attachment':
          visitorView();
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 1, read: 'own', update: 0, delete: 0 });
          channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.member({ create: 1, read: 1, update: 0, delete: 1 });
          channels.project.guest({ create: 0, read: 1, update: 0, delete: 0 });
          break;
        case 'label':
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 0, read: 0, update: 0, delete: 0 });
          channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.member({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.guest({ create: 0, read: 0, update: 0, delete: 0 });
          break;
        case 'task':
          visitorView();
          channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.organization.member({ create: 0, read: 0, update: 0, delete: 0 });
          channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.member({ create: 1, read: 1, update: 1, delete: 1 });
          channels.project.guest({ create: 0, read: 1, update: 0, delete: 0 });
          break;
      }
    },
  );

  return { name: 'projects', rules };
})();

const coursesRoles = createRoleRegistry(['admin', 'staff', 'student', 'guest', 'owner', 'coach', 'follower'] as const);

/** A course, section and project chain with products at any depth; staff are elevated on courses and sections. */
export const coursesMatrixFixture: MatrixFixture = (() => {
  const hierarchy = createEntityHierarchy(coursesRoles)
    .user()
    .organization({ roles: ['admin', 'staff', 'guest'], elevated: ['admin'], drafts: { prepareRoles: ['admin'] }, broughtAlongRole: 'guest' })
    .channel('course', { parent: 'organization', roles: ['staff', 'student', 'guest'], elevated: ['staff'], drafts: { prepareRoles: ['staff'] } })
    .channel('courseSection', { parent: 'course', roles: ['staff', 'student', 'guest'], elevated: ['staff'], drafts: { prepareRoles: ['staff'] } })
    .channel('project', { parent: 'courseSection', roles: ['owner', 'coach', 'follower'], drafts: { prepareRoles: ['owner'] } })
    .product('item', { parent: 'project', nullableAncestors: ['project', 'courseSection', 'course'] })
    .product('label', { parent: 'project', nullableAncestors: ['project', 'courseSection', 'course'] })
    .product('material', { parent: 'courseSection', nullableAncestors: ['courseSection'] })
    .product('comment', { parent: 'project', nullableAncestors: ['project', 'courseSection', 'course'] })
    .product('attachment', { parent: 'project', nullableAncestors: ['project', 'courseSection', 'course'] })
    .build();

  type Role = 'admin' | 'staff' | 'student' | 'guest' | 'owner' | 'coach' | 'follower';
  const rules = rulesOver<'organization' | 'course' | 'courseSection' | 'project', Role>(hierarchy, ({ entityType, channels, visitorView }) => {
    switch (entityType) {
      case 'organization':
        channels.organization.admin({ read: 1, update: 1, delete: 1 });
        channels.organization.staff({ read: 1, update: 0, delete: 0 });
        channels.organization.guest({ read: 1, update: 0, delete: 0 });
        break;
      case 'course':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({ create: 1, read: 1 });
        channels.organization.guest({});
        channels.course.staff({ read: 1, update: 1, delete: 1 });
        channels.course.student({ read: 1 });
        channels.course.guest({ read: 1 });
        break;
      case 'courseSection':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({ read: 1 });
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ read: 1 });
        channels.course.guest({});
        channels.courseSection.staff({ read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ read: 1 });
        channels.courseSection.guest({ read: 1 });
        break;
      case 'project':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({ create: 1, read: 1 });
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ create: 1, read: 1 });
        channels.course.guest({});
        channels.courseSection.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ create: 1, read: 1 });
        channels.courseSection.guest({});
        channels.project.owner({ read: 1, update: 1, delete: 1 });
        channels.project.coach({ read: 1 });
        channels.project.follower({ read: 1 });
        break;
      case 'item':
        visitorView();
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({});
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.course.guest({ read: 1 });
        channels.courseSection.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.courseSection.guest({ read: 1 });
        channels.project.owner({ create: 1, read: 1, update: 1, delete: 1 });
        channels.project.coach({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.project.follower({ create: 1, read: 1, update: 'own', delete: 'own' });
        break;
      case 'label':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({});
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ read: 1 });
        channels.course.guest({ read: 1 });
        channels.courseSection.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ read: 1 });
        channels.courseSection.guest({ read: 1 });
        channels.project.owner({ create: 1, read: 1, update: 1, delete: 1 });
        channels.project.coach({ create: 1, read: 1 });
        channels.project.follower({ create: 1, read: 1 });
        break;
      case 'material':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({});
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ read: 1 });
        channels.course.guest({ read: 1 });
        channels.courseSection.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ read: 1 });
        channels.courseSection.guest({ read: 1 });
        break;
      case 'comment':
        visitorView();
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({});
        channels.organization.guest({});
        channels.course.staff({ create: 1, read: 1, update: 'own', delete: 1 });
        channels.course.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.course.guest({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.courseSection.staff({ create: 1, read: 1, update: 'own', delete: 1 });
        channels.courseSection.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.courseSection.guest({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.project.owner({ create: 1, read: 1, update: 'own', delete: 1 });
        channels.project.coach({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.project.follower({ create: 1, read: 1, update: 'own', delete: 'own' });
        break;
      case 'attachment':
        channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });
        channels.organization.staff({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.organization.guest({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.course.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.course.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.course.guest({ read: 1 });
        channels.courseSection.staff({ create: 1, read: 1, update: 1, delete: 1 });
        channels.courseSection.student({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.courseSection.guest({ read: 1 });
        channels.project.owner({ create: 1, read: 1, update: 1, delete: 1 });
        channels.project.coach({ create: 1, read: 1, update: 'own', delete: 'own' });
        channels.project.follower({ create: 1, read: 1, update: 'own', delete: 'own' });
        break;
    }
  });

  return { name: 'courses', rules };
})();
