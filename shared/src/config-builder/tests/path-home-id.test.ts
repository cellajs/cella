// review:unreviewed

import { describe, expect, it } from 'vitest';
import { deepHierarchy } from '../../testing/deep-fixture.ts';
import { pathHomeId } from '../path-home-id.ts';

/** The path rule stays equivalent to deepest-non-null-ancestor: the last segment is the home. */
describe('path-home-id (materialized id-path rule)', () => {
  const h = deepHierarchy;

  const fullDepthRow = { id: 'i1', projectId: 'p1', courseSectionId: 's1', courseId: 'c1', organizationId: 'o1' };
  const organizationRow = { ...fullDepthRow, projectId: null, courseSectionId: null, courseId: null };

  describe('resolvePath of a product row', () => {
    it('joins non-null ancestors root-first', () => {
      expect(h.resolvePath('item', fullDepthRow)).toBe('o1/c1/s1/p1');
    });

    it('skips null ancestors (variable-depth rows)', () => {
      expect(h.resolvePath('item', { ...fullDepthRow, projectId: null })).toBe('o1/c1/s1');
      expect(h.resolvePath('item', { ...fullDepthRow, courseSectionId: null })).toBe('o1/c1/p1');
      expect(h.resolvePath('item', organizationRow)).toBe('o1');
    });

    it('is null without the organization id', () => {
      expect(h.resolvePath('item', { ...fullDepthRow, organizationId: null })).toBeNull();
    });

    it('last segment equals resolveHomeId for every depth', () => {
      const rows = [fullDepthRow, { ...fullDepthRow, projectId: null }, { ...fullDepthRow, projectId: null, courseSectionId: null }, organizationRow];
      for (const row of rows) {
        const path = h.resolvePath('item', row);
        expect(path && pathHomeId(path)).toBe(h.resolveHomeId('item', row));
      }
    });
  });

  describe('resolvePath of a channel row', () => {
    it('organization path is its own id', () => {
      expect(h.resolvePath('organization', { id: 'o1' })).toBe('o1');
    });

    it('appends own id to the ancestor chain', () => {
      expect(h.resolvePath('course', { id: 'c1', organizationId: 'o1' })).toBe('o1/c1');
      expect(h.resolvePath('project', { id: 'p1', courseSectionId: 's1', courseId: 'c1', organizationId: 'o1' })).toBe('o1/c1/s1/p1');
    });

    it('skips null intermediate ancestors (org-level project)', () => {
      expect(h.resolvePath('project', { id: 'p1', courseSectionId: null, courseId: null, organizationId: 'o1' })).toBe('o1/p1');
    });

    it('is null without the organization or own id', () => {
      expect(h.resolvePath('course', { id: 'c1', organizationId: null })).toBeNull();
      expect(h.resolvePath('course', { organizationId: 'o1' })).toBeNull();
    });
  });

  describe('pathHomeId', () => {
    it('picks the deepest segment', () => {
      expect(pathHomeId('o1/c1/p1')).toBe('p1');
      expect(pathHomeId('o1')).toBe('o1');
    });
  });
});
