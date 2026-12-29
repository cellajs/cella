// review:unreviewed

import { describe, expect, it } from 'vitest';
import { makeDeepHierarchy } from '../../testing/deep-fixture.ts';

/** Template configs lack variable-depth rows; `course` stays non-nullable to test where `getPossibleHomeChannels` ends. */
describe('the deepest non-null ancestor rule of EntityHierarchy', () => {
  const h = makeDeepHierarchy(['project', 'courseSection']);

  const fullDepthRow = { id: 'i1', projectId: 'p1', courseSectionId: 's1', courseId: 'c1', organizationId: 'o1' };

  describe('resolveNonNullAncestors', () => {
    it('returns all non-null ancestors most-specific first', () => {
      expect(h.resolveNonNullAncestors('item', fullDepthRow)).toEqual([
        { type: 'project', id: 'p1' },
        { type: 'courseSection', id: 's1' },
        { type: 'course', id: 'c1' },
        { type: 'organization', id: 'o1' },
      ]);
    });

    it('skips null ancestor ids (variable-depth row)', () => {
      const sectionRow = { ...fullDepthRow, projectId: null };
      expect(h.resolveNonNullAncestors('item', sectionRow).map((a) => a.type)).toEqual(['courseSection', 'course', 'organization']);
    });

    it('skips an empty id, which an optimistic row holds for an id it does not know yet', () => {
      expect(h.resolveNonNullAncestors('item', { ...fullDepthRow, projectId: '' }).map((a) => a.type)).toEqual([
        'courseSection',
        'course',
        'organization',
      ]);
    });

    // Read as null, the row would count as homed higher up, and a move out of the channel would go unseen.
    it.each([undefined, 42])('throws for an ancestor id of %s', (projectId) => {
      expect(() => h.resolveNonNullAncestors<string>('item', { ...fullDepthRow, projectId })).toThrow(/projectId/);
    });
  });

  describe('resolveHomeId', () => {
    it('is the declared parent when present', () => {
      expect(h.resolveHomeId('item', fullDepthRow)).toBe('p1');
    });

    it('falls through nullable ancestors to the home', () => {
      expect(h.resolveHomeId('item', { ...fullDepthRow, projectId: null })).toBe('s1');
      expect(h.resolveHomeId('item', { ...fullDepthRow, projectId: null, courseSectionId: null })).toBe('c1');
    });

    it('is null only when every ancestor id is null', () => {
      expect(h.resolveHomeId('item', { id: 'i1', projectId: null, courseSectionId: null, courseId: null, organizationId: null })).toBeNull();
    });

    it('degrades to the declared parent without nullable ancestors', () => {
      expect(h.resolveHomeId('task', fullDepthRow)).toBe('p1');
    });
  });

  describe('getPossibleHomeChannels', () => {
    it('is the ancestor prefix up to the first non-nullable level', () => {
      expect(h.getPossibleHomeChannels('item')).toEqual(['project', 'courseSection', 'course']);
    });

    it('is just the declared parent without nullable ancestors', () => {
      expect(h.getPossibleHomeChannels('task')).toEqual(['project']);
    });
  });

  describe('resolveAncestorIdsAt', () => {
    const organizationProject = { id: 'p1', courseSectionId: null, courseId: null, organizationId: 'o1' };

    it('homes a new row at the channel: the ids above it copied, a null one too, the levels below it null', () => {
      expect(h.resolveAncestorIdsAt('item', 'project', organizationProject)).toEqual({
        projectId: 'p1',
        courseSectionId: null,
        courseId: null,
        organizationId: 'o1',
      });
      const atCourse = h.resolveAncestorIdsAt('item', 'course', { id: 'c1', organizationId: 'o1' });
      expect(atCourse).toEqual({ projectId: null, courseSectionId: null, courseId: 'c1', organizationId: 'o1' });
      expect(atCourse && h.resolveHomeId<string>('item', atCourse)).toBe('c1');
    });

    it('leaves out a column the channel row lacks, and is null for a channel off the chain', () => {
      expect(h.resolveAncestorIdsAt('item', 'project', { id: 'p1', organizationId: 'o1' })).toEqual({ projectId: 'p1', organizationId: 'o1' });
      expect(h.resolveAncestorIdsAt('course', 'project', organizationProject)).toBeNull();
    });
  });
});
