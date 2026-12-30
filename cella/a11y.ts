// review:reviewed by:flipvanhaaren (2026-12-11, 40eef1a6)

import { auditContrast, defineA11yBase, type Page, type Session, settle } from '@cellajs/cli/a11y';
import { createClient, createConfig } from '../sdk/gen/client/index.ts';
import { getMe, listMyMemberships, listOrganizations, updateMe } from '../sdk/gen/index.ts';

/** SDK client for the signed-in user that validates responses against the spec and includes request details on error. */
export function apiClient({ apiUrl, header }: Session) {
  const client = createClient(createConfig({ baseUrl: apiUrl, headers: { cookie: header }, throwOnError: true }));
  client.interceptors.error.use((error, response, _request, options) =>
    response && !response.ok ? new Error(`${options.method} ${options.url} returned ${response.status}`) : error,
  );
  return client;
}

export const openMenuSheet = (page: Page) => pressNavItem(page, 'Menu');

/** Presses a nav button by label; dispatching a click avoids hover states and tooltips in screenshots. */
async function pressNavItem(page: Page, name: string) {
  const navs = page.locator('#sidebar-nav, #bottom-bar-nav, #floating-nav');
  // A substring: a count badge or the account's avatar adds to the label
  await navs.getByRole('button', { name }).filter({ visible: true }).dispatchEvent('click');
  await settle(page);
}

export const openSearchSheet = (page: Page) => pressNavItem(page, 'Search');

export const openAccountSheet = (page: Page) => pressNavItem(page, 'Account');

/** The `pnpm cella a11y` states: every page type plus the overlays rendered outside a page (WCAG-EM steps 2 and 3). */
export default defineA11yBase({
  prepare: async (user) => {
    const client = apiClient(user);
    const { user: me } = await getMe({ client });
    // `/me` overwrites the contrast the browser context seeds into the UI store, on every authenticated page.
    if (me.contrast !== auditContrast) await updateMe({ client, body: { contrast: auditContrast } });
  },

  // The development sign-in banner, fixed over the bottom of the public pages
  suppress: { alerts: ['test-credentials'] },

  placeholders: {
    /** Prefers the first organization the audit user administers: settings and the invite dialog need an admin. */
    org: async (user) => {
      const client = apiClient(user);
      const [{ results: organizations }, { results: memberships }] = await Promise.all([
        listOrganizations({ client, query: { maxPageSize: 50 } }),
        listMyMemberships({ client, query: { maxPageSize: 1000 } }),
      ]);
      const [administered] = memberships
        .filter((membership) => membership.channelType === 'organization' && membership.role === 'admin' && !membership.hidden)
        .sort((a, b) => a.displayOrder - b.displayOrder);
      const organization = organizations.find(({ id }) => id === administered?.channelId) ?? organizations[0];
      return organization ? `/@${organization.slug}` : null;
    },
  },

  sources: ['frontend/src/**/*.ts', 'frontend/src/**/*.tsx', 'frontend/src/**/*.css', ':!**/*.test.*', ':!**/*.stories.*', ':!**/tests/**'],

  states: [
    { id: 'marketing-home', path: '/about', auth: false },
    { id: 'features', path: '/features', auth: false },
    { id: 'sync-engine', path: '/sync-engine', auth: false },
    { id: 'contact', path: '/contact', auth: false, forms: ['required', 'personal'] },
    { id: 'legal-privacy', path: '/legal/privacy', auth: false },
    { id: 'legal-accessibility', path: '/legal/accessibility', auth: false },

    { id: 'docs-overview', path: '/docs/overview', auth: false },
    { id: 'docs-operations', path: '/docs/operations', auth: false },
    { id: 'docs-schemas', path: '/docs/schemas', auth: false },
    { id: 'docs-page', path: '/docs/page/quickstart', auth: false },
    // The floating nav's buttons are Tab stops at this width only
    { id: 'docs-page-phone', path: '/docs/page/architecture', auth: false, context: { viewport: { width: 390, height: 800 } } },
    {
      id: 'docs-search',
      overlay: true,
      path: '/docs/overview',
      auth: false,
      // The docs keep their own Mod + K
      open: async (page) => {
        await page.keyboard.press('ControlOrMeta+K');
        await settle(page);
      },
    },

    { id: 'sign-in', path: '/auth/authenticate', auth: false, forms: ['required', 'personal', 'sign-in'] },
    {
      id: 'sign-in-email',
      path: '/auth/authenticate',
      auth: false,
      open: async (page) => {
        await page.getByRole('textbox').first().fill('someone@example.com');
        await page.keyboard.press('Enter');
        await settle(page);
      },
    },
    { id: 'auth-error', path: '/auth/error', auth: false },

    { id: 'home', path: '/home', auth: true },
    { id: 'account', path: '/account', auth: true, forms: ['personal'] },
    { id: 'org-attachments', path: '{org}/organization/attachments', auth: true },
    { id: 'org-members', path: '{org}/organization/members', auth: true },
    { id: 'org-settings', path: '{org}/organization/settings', auth: true },
    { id: 'system-users', path: '/system/users', auth: true },
    { id: 'system-tenants', path: '/system/tenants', auth: true },

    // No overlay: the page beside a pinned sheet stays in use and must be exposed. Pinning needs the `2xl` width.
    {
      id: 'menu-sheet-pinned',
      path: '/home',
      auth: true,
      context: { viewport: { width: 1500, height: 900 } },
      open: async (page) => {
        await openMenuSheet(page);
        const preferences = page.getByRole('button', { name: 'Preferences' });
        await preferences.click();
        await page.getByRole('switch', { name: /keep menu open/i }).click();
        // An open panel dims the menu behind it
        await preferences.click();
        await settle(page);
      },
    },

    { id: 'menu-sheet', overlay: true, path: '/home', auth: true, open: openMenuSheet },
    { id: 'search-sheet', overlay: true, path: '/home', auth: true, open: openSearchSheet },
    { id: 'account-sheet', overlay: true, path: '/home', auth: true, open: openAccountSheet },
    {
      // No `forms`: its submit button is disabled until the list holds an address, and an empty form cannot be sent
      id: 'invite-dialog',
      overlay: true,
      path: '{org}/organization/members',
      auth: true,
      open: async (page) => {
        await page.getByRole('button', { name: 'Invite' }).click();
        await settle(page);
        await page.getByRole('button', { name: /by email/i }).click();
        await settle(page);
      },
    },
    {
      id: 'member-sheet',
      overlay: true,
      path: '{org}/organization/members',
      auth: true,
      open: async (page) => {
        await page.getByRole('gridcell').getByRole('button').first().click();
        await settle(page);
      },
    },
  ],
});
