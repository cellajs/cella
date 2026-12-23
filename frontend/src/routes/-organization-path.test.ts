// review:unreviewed

import { createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { describe, expect, it } from 'vitest';

/** The organization layout beside app pages, with the path its folder `_app/@{$organizationSlug}` generates. */
function createTestRouter() {
  const rootRoute = createRootRoute();
  const appRoute = createRoute({ getParentRoute: () => rootRoute, id: '_app' });
  const organizationRoute = createRoute({ getParentRoute: () => appRoute, path: '@{$organizationSlug}' });
  const tabsRoute = createRoute({ getParentRoute: () => organizationRoute, path: 'organization' });
  const membersRoute = createRoute({ getParentRoute: () => tabsRoute, path: 'members' });
  const homeRoute = createRoute({ getParentRoute: () => appRoute, path: 'home' });
  const docsRoute = createRoute({ getParentRoute: () => rootRoute, path: 'docs' });
  const routeTree = rootRoute.addChildren([
    appRoute.addChildren([organizationRoute.addChildren([tabsRoute.addChildren([membersRoute])]), homeRoute]),
    docsRoute,
  ]);
  return { router: createRouter({ routeTree, history: createMemoryHistory() }), organizationRoute };
}

describe('organization path', () => {
  const { router, organizationRoute } = createTestRouter();

  it.each([
    ['/@acme', 'acme'],
    ['/@acme/organization/members', 'acme'],
  ])('%s opens the organization layout with the slug %s', (path, slug) => {
    const [branch, params] = router.getMatchedRoutes(path);
    expect(branch).toContain(organizationRoute);
    expect(params.organizationSlug).toBe(slug);
  });

  it.each(['/home', '/docs', '/+4k2m9x7qb1r8tz', '/acme'])('%s never opens the organization layout', (path) => {
    expect(router.getMatchedRoutes(path)[0]).not.toContain(organizationRoute);
  });
});

/** The first URL segment of each route file: `./_app/@{$organizationSlug}/route.tsx` gives `@{$organizationSlug}`. */
const firstSegments = Object.keys(import.meta.glob('./**/*.tsx')).flatMap((file) => {
  const segments = file.slice(2, -'.tsx'.length).split(/[/.]/);
  if (segments.some((segment) => segment.startsWith('-'))) return [];
  const first = segments.find((segment) => !segment.startsWith('_') && !segment.startsWith('('));
  return first ? [{ file, first }] : [];
});

describe('first path segment', () => {
  it('finds the route files', () => {
    expect(firstSegments.map(({ first }) => first)).toContain('@{$organizationSlug}');
  });

  it('must not let a route file start its path with a param, which would take every organization path and short link', () => {
    expect(firstSegments.filter(({ first }) => /^[{$]/.test(first))).toEqual([]);
  });

  it('must not let a route file other than the organization layout start its path with a mark', () => {
    const marked = firstSegments.filter(({ first }) => /^[@+]/.test(first));
    expect(marked.filter(({ first }) => first !== '@{$organizationSlug}')).toEqual([]);
  });
});
