// review:unreviewed

import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake route holds only the fields `resolveNavTabs` reads.
const fakeRoute = (over: Record<string, unknown>) => ({ children: [], options: { staticData: {} }, ...over });

const routesById: Record<string, unknown> = {};
const plainLocation = { state: {}, maskedLocation: undefined as unknown };
let location = plainLocation;
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ routesById, state: { location } }) }));

import { assumeNoArrangements } from 'shared/testing/arrangements';
import type { TKey } from '~/lib/i18n-locales';
import type { PlacementListOptions } from '~/lib/placements';
import { guardNavTabs, navTabRedirectTarget } from '~/modules/common/page/tab-guard';
import { resolveChannelTabs } from '~/modules/common/page/tab-routes';

// Fixtures use synthetic labels that are not real translation keys.
const key = (s: string) => s as TKey;

assumeNoArrangements();

function seedRoutes(id: string, tabsSlot: string) {
  const members = fakeRoute({
    path: 'members',
    fullPath: `${id}/members`,
    options: { staticData: { navTab: { id: 'members', label: key('c:members'), order: 10 } } },
  });
  const reports = fakeRoute({
    path: 'reports',
    fullPath: `${id}/reports`,
    options: { staticData: { navTab: { id: 'reports', label: key('c:reports'), order: 15 } } },
  });
  const settings = fakeRoute({
    path: 'settings',
    fullPath: `${id}/settings`,
    options: { staticData: { navTab: { id: 'settings', label: key('c:settings'), order: 20, requires: 'update' } } },
  });
  const dataTabRoute = fakeRoute({ path: '$ltiTab', fullPath: `${id}/$ltiTab` });
  routesById[id] = fakeRoute({ fullPath: id, children: [members, reports, settings, dataTabRoute], options: { staticData: { tabsSlot } } });
}

describe('guardNavTabs forwards bare-parent and disabled-tab navigations in beforeLoad', () => {
  beforeEach(() => {
    location = plainLocation;
    for (const key of Object.keys(routesById)) delete routesById[key];
    seedRoutes('/org', 'organization.tabs');
  });

  interface Match {
    routeId: string;
    fullPath: string;
    pathname: string;
    params: unknown;
  }

  /** The thrown redirect's options; undefined when the guard passes. */
  function runGuard(matches: Match[], options?: Pick<PlacementListOptions, 'slotConfig' | 'allowedActions'>) {
    try {
      guardNavTabs(matches, '/org', options);
    } catch (thrown) {
      return (thrown as { options: Record<string, unknown> }).options;
    }
    return undefined;
  }

  const parentMatch: Match = { routeId: '/org', fullPath: '/org', pathname: '/org', params: {} };

  it('lands a bare parent navigation on the first resolved tab, preserving location parts', () => {
    const options = runGuard([parentMatch]);
    expect(options?.to).toBe('/org/members');
    expect(options).toMatchObject({ replace: true, search: true, hash: true, params: true });
  });

  it('forwards off a route tab hidden by stored arrangement, and passes enabled tabs through', () => {
    const membersMatch: Match = { routeId: '/org/members', fullPath: '/org/members', pathname: '/org/members', params: {} };
    expect(runGuard([parentMatch, membersMatch])).toBeUndefined();
    const options = runGuard([parentMatch, membersMatch], { slotConfig: { hidden: ['members'] } });
    expect(options?.to).toBe('/org/reports');
  });

  it('sends a tab whose action is not allowed to the layout when no tab is left, and lets the layout through', () => {
    const settingsMatch: Match = { routeId: '/org/settings', fullPath: '/org/settings', pathname: '/org/settings', params: {} };
    expect(runGuard([parentMatch, settingsMatch], { allowedActions: [] })?.to).toBe('/org/members');
    const nothingLeft = { slotConfig: { hidden: ['members', 'reports'] }, allowedActions: [] };
    expect(runGuard([parentMatch, settingsMatch], nothingLeft)).toMatchObject({ to: '/org', replace: true });
    expect(runGuard([parentMatch], nothingLeft)).toBeUndefined();
  });

  it('leaves behind the search of a tab it forwards off: its sort and filters mean nothing to the landing tab', () => {
    const membersMatch: Match = { routeId: '/org/members', fullPath: '/org/members', pathname: '/org/members', params: {} };
    const options = runGuard([parentMatch, membersMatch], { slotConfig: { hidden: ['members'] } });
    expect(options?.search).toEqual({});
    expect(options).toMatchObject({ replace: true, hash: true });
  });

  it('keeps the settings sheet open that hid the tab below it, under its own URL', () => {
    location = {
      state: { tabSheet: { id: 'settings', backgroundBelow: true } },
      maskedLocation: { pathname: '/org/settings', search: {}, hash: 'tabs' },
    };
    const membersMatch: Match = { routeId: '/org/members', fullPath: '/org/members', pathname: '/org/members', params: {} };
    const options = runGuard([parentMatch, membersMatch], { slotConfig: { hidden: ['members'] } });
    expect(options).toMatchObject({
      to: '/org/reports',
      // The entry below shows the hidden tab: closing the sheet may not step back to it
      state: { tabSheet: { id: 'settings', backgroundBelow: false } },
      mask: { to: '/org/settings', search: {}, hash: 'tabs' },
    });
  });
});

// Attack: a tab that data adds launches on mount and sends the person's identity to the LTI tool.
describe("the tabs data adds, an LTI tool's", () => {
  beforeEach(() => {
    for (const key of Object.keys(routesById)) delete routesById[key];
    seedRoutes('/org', 'organization.tabs');
  });

  const dataTabs = [{ id: 'lti-tool', title: 'Peer review' }];

  it('are never where a redirect lands, though the stored order puts one first', () => {
    const slotConfig = { order: ['lti-tool', 'members', 'reports'], hidden: ['members'] };
    const target = navTabRedirectTarget('/org', '/org/members', { dataTabs, slotConfig });
    expect(target?.id).toBe('reports');
  });

  it('stay on the bar when the stored hidden ids name one', () => {
    const tabs = resolveChannelTabs('organization', { organizationSlug: 'acme' }, { dataTabs, slotConfig: { hidden: ['lti-tool'] } });
    expect(tabs.map((tab) => tab.id)).toContain('lti-tool');
  });
});
