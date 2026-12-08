import { QueryObserver } from '@tanstack/react-query';
import type { EntityType } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

// Synthetic sub-org hierarchy (real builder instance) because base cella has no sub-org
// channels. Task is a product homed at the `team` channel, two channels below `course`.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('course', { parent: 'organization', roles: roles.all })
    .channel('project', { parent: 'course', roles: roles.all })
    .channel('team', { parent: 'project', roles: roles.all })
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

// Sub-org channels are absent from the route context, so viewing detection uses the query cache.
let routeMatches: { context?: Record<string, unknown> }[] = [];
vi.mock('~/routes/-router-instance', () => ({
  getRouter: () => ({ state: { matches: routeMatches } }),
}));

stubLocalStorage();

const { createEntityKeys } = await import('~/query/basic/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/basic/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { isViewingPath } = await import('~/query/realtime/sync-priority');

// The synthetic 'task' type exists only in this file's shared mock, hence the casts.
const task = 'task' as EntityType;
const taskKeys = createEntityKeys(task);
registerEntityQueryKeys(task, taskKeys);

/** Mount a headless observer matching the signal produced by a component rendering this query. */
function observe(queryKey: readonly unknown[]): () => void {
  const observer = new QueryObserver(queryClient, { queryKey: [...queryKey], queryFn: async () => [] });
  return observer.subscribe(() => {});
}

describe('isViewingPath with sub-org channels', () => {
  afterEach(() => {
    queryClient.clear();
    routeMatches = [];
  });

  it('resolves a home below the organization by observation: slug routes and unrouted board panels both work', () => {
    routeMatches = [{ context: { organizationId: 'org-1' } }]; // Slug routes and boards name no team.
    const path = 'org-1/course-1/project-1/team-8';
    expect(isViewingPath('org-1', path)).toBe(false);

    const unsubscribe = observe(taskKeys.list.home('org-1', 'team-8'));
    expect(isViewingPath('org-1', path)).toBe(true);

    unsubscribe();
    expect(isViewingPath('org-1', path)).toBe(false);
  });

  // A feed's key names the channel it reads below, never each home: the frames of its rows read on the background tier.
  it('puts a row homed two channels below a feed on screen, and a row of another branch not', () => {
    routeMatches = [{ context: { organizationId: 'org-1' } }];
    const unsubscribe = observe(['task', 'list', { courseId: 'course-1', q: '' }]);

    expect(isViewingPath('org-1', 'org-1/course-1/project-1/team-1')).toBe(true);
    expect(isViewingPath('org-1', 'org-1/course-2/project-2/team-2')).toBe(false);

    unsubscribe();
  });
});
