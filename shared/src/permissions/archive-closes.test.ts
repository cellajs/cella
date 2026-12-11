// review status:unreviewed

import { describe, expect, it } from 'vitest';
import type { EntityActionType } from '../../types.ts';
import { type DeepChannelType, deepOverrides } from '../testing/deep-fixture.ts';
import { archiveCloses } from './archive-closes.ts';
import type { RowToCheck } from './engine/types.ts';

type Ids = Partial<Record<DeepChannelType, string | null>>;

// The deep vocabulary is typed independently of the app config: a row to check is cast to the app's shape.
const row = (entityType: string, channelIds: Ids, fields?: Record<string, unknown>): RowToCheck =>
  ({ entityType, id: `${entityType}-row`, channelIds, ...(fields && { fields }) }) as unknown as RowToCheck;

const archivedIds = new Set(['course-archived', 'section-archived', 'project-archived']);

const org = { organization: 'org' };
const liveCourse = { ...org, course: 'course-live' };
const archivedCourse = { ...org, course: 'course-archived' };
const itemIn = (courseSection: string | null, project: string | null, course: string | null = 'course-live'): Ids => ({
  ...org,
  course,
  courseSection,
  project,
});

describe('archiveCloses', () => {
  it.each<{ name: string; action: EntityActionType; target: RowToCheck; vetoed: boolean }>([
    { name: 'an update of an archived channel', action: 'update', target: row('course', org, { archived: true }), vetoed: true },
    { name: 'a delete of an archived channel', action: 'delete', target: row('course', org, { archived: true }), vetoed: false },
    { name: 'a read of an archived channel', action: 'read', target: row('course', org, { archived: true }), vetoed: false },
    { name: 'an update of a live channel', action: 'update', target: row('course', org, { archived: false }), vetoed: false },
    {
      name: 'an update of a live channel inside an archived one',
      action: 'update',
      target: row('courseSection', archivedCourse, { archived: false }),
      vetoed: true,
    },
    {
      name: 'an update of a live channel inside a live one',
      action: 'update',
      target: row('courseSection', liveCourse, { archived: false }),
      vetoed: false,
    },
    {
      name: 'a delete of a live channel inside an archived one',
      action: 'delete',
      target: row('courseSection', archivedCourse, { archived: false }),
      vetoed: true,
    },
    {
      name: 'a delete of an archived channel inside a live one',
      action: 'delete',
      target: row('courseSection', liveCourse, { archived: true }),
      vetoed: false,
    },
    {
      name: 'an update of a live channel two levels inside an archived one',
      action: 'update',
      target: row('project', { ...archivedCourse, courseSection: 'section-live' }, { archived: false }),
      vetoed: true,
    },
    { name: 'a create of a sub-channel in an archived channel', action: 'create', target: row('courseSection', archivedCourse), vetoed: true },
    { name: 'a create of a sub-channel in a live channel', action: 'create', target: row('courseSection', liveCourse), vetoed: false },
    {
      name: 'a create of a sub-channel in a live channel inside an archived one',
      action: 'create',
      target: row('project', { ...archivedCourse, courseSection: 'section-live' }),
      vetoed: true,
    },
    {
      name: 'a create of a product in an archived channel',
      action: 'create',
      target: row('item', itemIn('section-live', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a create of a product in a live channel',
      action: 'create',
      target: row('item', itemIn('section-live', 'project-live')),
      vetoed: false,
    },
    {
      name: 'an update of a product homed in an archived channel',
      action: 'update',
      target: row('item', itemIn('section-live', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a delete of a product homed in an archived channel',
      action: 'delete',
      target: row('item', itemIn('section-live', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a read of a product homed in an archived channel',
      action: 'read',
      target: row('item', itemIn('section-live', 'project-archived')),
      vetoed: false,
    },
    {
      name: 'an update of a product homed at an archived section, with no project',
      action: 'update',
      target: row('item', itemIn('section-archived', null)),
      vetoed: true,
    },
    { name: 'an update of a product homed in the organization', action: 'update', target: row('item', itemIn(null, null, null)), vetoed: false },
    { name: 'a create of a product in the organization', action: 'create', target: row('item', itemIn(null, null, null)), vetoed: false },
    {
      name: 'an update of a product homed live under an archived ancestor',
      action: 'update',
      target: row('item', itemIn('section-archived', 'project-live', 'course-archived')),
      vetoed: true,
    },
    {
      name: 'a create of a product homed live under an archived course alone',
      action: 'create',
      target: row('item', itemIn('section-live', 'project-live', 'course-archived')),
      vetoed: true,
    },
  ])('$name: vetoed $vetoed', ({ action, target, vetoed }) => {
    expect(archiveCloses(action, target, archivedIds, deepOverrides)).toBe(vetoed);
  });
});
