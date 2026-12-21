// review:unreviewed

import { describe, expect, it } from 'vitest';
import type { EntityActionType } from '../../types.ts';
import { type DeepChannelType, type DeepEntityType, deepHierarchy, deepRow } from '../testing/deep-fixture.ts';
import { archiveCloses } from './archive-closes.ts';
import type { RowToCheck } from './engine/types.ts';

type Ids = Partial<Record<DeepChannelType, string | null>>;

const row = (entityType: DeepEntityType, channelIds: Ids, fields?: Record<string, unknown>): RowToCheck =>
  deepRow({ entityType, id: `${entityType}-row`, channelIds, ...(fields && { fields }) });

const archivedIds = new Set(['course-archived', 'section-archived', 'project-archived']);

const org = { organization: 'org' };
const openCourse = { ...org, course: 'course-open' };
const archivedCourse = { ...org, course: 'course-archived' };
const itemIn = (courseSection: string | null, project: string | null, course: string | null = 'course-open'): Ids => ({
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
    { name: 'an update of an open channel', action: 'update', target: row('course', org, { archived: false }), vetoed: false },
    {
      name: 'an update of an open channel inside an archived one',
      action: 'update',
      target: row('courseSection', archivedCourse, { archived: false }),
      vetoed: true,
    },
    {
      name: 'an update of an open channel inside an open one',
      action: 'update',
      target: row('courseSection', openCourse, { archived: false }),
      vetoed: false,
    },
    {
      name: 'a delete of an open channel inside an archived one',
      action: 'delete',
      target: row('courseSection', archivedCourse, { archived: false }),
      vetoed: true,
    },
    {
      name: 'a delete of an archived channel inside an open one',
      action: 'delete',
      target: row('courseSection', openCourse, { archived: true }),
      vetoed: false,
    },
    {
      name: 'an update of an open channel two levels inside an archived one',
      action: 'update',
      target: row('project', { ...archivedCourse, courseSection: 'section-open' }, { archived: false }),
      vetoed: true,
    },
    { name: 'a create of a sub-channel in an archived channel', action: 'create', target: row('courseSection', archivedCourse), vetoed: true },
    { name: 'a create of a sub-channel in an open channel', action: 'create', target: row('courseSection', openCourse), vetoed: false },
    {
      name: 'a create of a sub-channel in an open channel inside an archived one',
      action: 'create',
      target: row('project', { ...archivedCourse, courseSection: 'section-open' }),
      vetoed: true,
    },
    {
      name: 'a create of a product in an archived channel',
      action: 'create',
      target: row('item', itemIn('section-open', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a create of a product in an open channel',
      action: 'create',
      target: row('item', itemIn('section-open', 'project-open')),
      vetoed: false,
    },
    {
      name: 'an update of a product homed in an archived channel',
      action: 'update',
      target: row('item', itemIn('section-open', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a delete of a product homed in an archived channel',
      action: 'delete',
      target: row('item', itemIn('section-open', 'project-archived')),
      vetoed: true,
    },
    {
      name: 'a read of a product homed in an archived channel',
      action: 'read',
      target: row('item', itemIn('section-open', 'project-archived')),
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
      name: 'an update of a product homed open under an archived ancestor',
      action: 'update',
      target: row('item', itemIn('section-archived', 'project-open', 'course-archived')),
      vetoed: true,
    },
    {
      name: 'a create of a product homed open under an archived course alone',
      action: 'create',
      target: row('item', itemIn('section-open', 'project-open', 'course-archived')),
      vetoed: true,
    },
  ])('$name: vetoed $vetoed', ({ action, target, vetoed }) => {
    expect(archiveCloses(action, target, archivedIds, deepHierarchy)).toBe(vetoed);
  });
});
