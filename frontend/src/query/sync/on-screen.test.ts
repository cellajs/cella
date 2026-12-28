// review:unreviewed

import { QueryObserver } from '@tanstack/react-query';
import type { EntityType } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

// A synthetic hierarchy from the real builder: the template has no sub-org channels.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member', 'participant'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('course', { parent: 'organization', roles: [roles.member] })
    .channel('project', { parent: 'course', roles: [roles.member] })
    .channel('team', { parent: 'project', roles: [roles.member] })
    .product('task', { parent: 'team' })
    .build();
  return {
    ...actual,
    appConfig: { slug: 'test', channelEntityTypes: hierarchy.channelTypes, entityIdColumnKeys: hierarchy.idColumnKeys, seenTrackedProductTypes: [] },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});

// Sub-org channels are absent from the route context: viewing detection reads the query cache.
let routeMatches: { context?: Record<string, unknown> }[] = [];
vi.mock('~/routes/-router-instance', () => ({
  getRouter: () => ({ state: { matches: routeMatches } }),
}));

stubLocalStorage();

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { isPathOnScreen } = await import('~/query/sync/on-screen');

// The synthetic 'task' type exists only in this file's mock of `shared`, hence the cast.
const task = 'task' as EntityType;
const taskKeys = createEntityKeys(task);
registerEntityQueryKeys(taskKeys);

/** Stands in for a component that renders this query. */
function observe(queryKey: readonly unknown[]): () => void {
  const observer = new QueryObserver(queryClient, { queryKey: [...queryKey], queryFn: async () => [] });
  return observer.subscribe(() => {});
}

describe('isPathOnScreen with sub-org channels', () => {
  afterEach(() => {
    queryClient.clear();
    routeMatches = [];
  });

  it('resolves a home below the organization by observation: slug routes and unrouted board panels both work', () => {
    routeMatches = [{ context: { organizationId: 'org-1' } }]; // Slug routes and boards name no team.
    const path = 'org-1/course-1/project-1/team-8';
    expect(isPathOnScreen('org-1', path)).toBe(false);

    for (const queryKey of [taskKeys.list.home('org-1', 'team-8'), taskKeys.list.all('org-1')]) {
      const unsubscribe = observe(queryKey);
      expect(isPathOnScreen('org-1', path)).toBe(true);

      unsubscribe();
      expect(isPathOnScreen('org-1', path)).toBe(false);
    }
  });

  // A feed's key identifies the channel it reads below, never each home: the frames of its rows read on the background tier.
  it('puts a row homed two channels below a feed on screen, and a row of another branch not', () => {
    routeMatches = [{ context: { organizationId: 'org-1' } }];
    const unsubscribe = observe(['task', 'list', { courseId: 'course-1', q: '' }]);

    expect(isPathOnScreen('org-1', 'org-1/course-1/project-1/team-1')).toBe(true);
    expect(isPathOnScreen('org-1', 'org-1/course-2/project-2/team-2')).toBe(false);

    unsubscribe();
  });
});
