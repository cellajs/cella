// review:reviewed by:flipvanhaaren (2026-12-11, 90664ec4)

import { defineScreenshotsBase, type Page } from '@cellajs/cli/screenshots';
import { listMyMemberships, listOrganizations } from '../sdk/gen/index.ts';
import { fileKindNames } from '../shared/src/file-kind.ts';
import { apiClient, openMenuSheet } from './a11y.ts';

/** A fold takes its row out of the match: the loop clicks the first unfolded row until none is left. */
const foldHidden = async (page: Page) => {
  const unfolded = page.locator('#nav-sheet [data-hidden-visible="true"][data-has-hidden="true"] > button');
  while (await unfolded.count()) await unfolded.first().click();
};

/** Opens the menu sheet and keeps it open beside the content. */
export const openMenu = async (page: Page) => {
  await openMenuSheet(page);
  await page.locator('#nav-sheet').waitFor();

  // The preference lives in the per-user IndexedDB store: the run sets it through the sheet's own switch.
  // By role: `#keepNavOpen` is Base UI's hidden 1x1 checkbox off-screen, which Playwright refuses to click.
  const preferences = page.getByRole('button', { name: 'Preferences', exact: true });
  await preferences.click();
  const keepOpen = page.getByRole('switch', { name: 'Keep menu open' });
  if ((await keepOpen.getAttribute('aria-checked')) !== 'true') await keepOpen.click();
  await preferences.click();
  await keepOpen.waitFor({ state: 'hidden' });
  await foldHidden(page);
};

/** Hides dev-only UI by stylesheet: the health dot renders only once the sheet's health check answers. */
export const hideDevUi = (page: Page) =>
  page.addStyleTag({ content: 'button[aria-label="toggle debug toolbar"], #nav-sheet .animate-status-pulse { visibility: hidden; }' });

/** Waits for the activity and MFA columns: a member row's last cell holds "-" until they arrive. */
export const membersFilled = (page: Page) =>
  page.waitForFunction(() =>
    /\d/.test([...(document.querySelector('.dg-row')?.querySelectorAll('[role="gridcell"]') ?? [])].at(-1)?.textContent ?? ''),
  );

/**
 * Hides, never removes, the header's dev-build entity id and "Upload cover" button: React still owns both nodes.
 * Locates by text, never by role: the open menu sheet takes the page behind it out of the accessibility tree.
 */
export const tidyHeader = async (page: Page) => {
  const hide = (elements: HTMLElement[]) => {
    for (const element of elements) element.style.visibility = 'hidden';
  };
  await page.locator('#pt span', { hasText: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/ }).evaluateAll(hide);
  await page.locator('button', { hasText: /^Upload cover$/ }).evaluateAll(hide);
};

const marketing = 'frontend/public/static/marketing/screenshots';

/** Marketing screenshots for `pnpm cella shoot`; `cella/screenshots.app.ts` adds, removes or overrides them. */
export default defineScreenshotsBase({
  // `marketing-config.tsx` and the README name the files by extension: change them together.
  format: 'webp',

  // Ratios match the frames in `device-mockup-frame.tsx`; a shot at another ratio is letterboxed inside its mockup.
  // A mockup draws a slide far smaller than the app: the narrowest viewport that fits the page keeps text readable.
  devices: {
    pc: { width: 1280, height: 720, scale: 2 }, // aspect-video
    // A menu sheet stands beside the content only from `2xl` up, which `appConfig.theme.screenSizes` puts at 1400px.
    pcWide: { width: 1408, height: 792, scale: 2 }, // aspect-video
    tablet: { width: 768, height: 1024, scale: 2 }, // aspect-3/4
    mobile: { width: 375, height: 667, scale: 2 }, // aspect-9/16
    // The /about hero's floating screen, which has no mockup frame: the ratio of a current phone
    phone: { width: 390, height: 844, scale: 2 }, // 9:19.5
    // The link preview: Open Graph readers show 1.91:1 whole, and none draws an image wider than 1200px
    card: { width: 1200, height: 630, scale: 1 },
  },

  // The dev banner and the first-visit menu hints of the public pages
  suppress: { alerts: ['test-credentials'], hints: ['floating-menu-marketing', 'floating-menu-docs'] },

  placeholders: {
    /** Prefers a published organization the user administers: the seed's first organization is a draft. */
    org: async (user) => {
      const client = apiClient(user);
      const [{ results: organizations }, { results: memberships }] = await Promise.all([
        listOrganizations({ client, query: { maxPageSize: 50 } }),
        listMyMemberships({ client, query: { maxPageSize: 1000 } }),
      ]);
      const published = organizations.filter(({ publishedAt }) => publishedAt);
      const organization =
        memberships
          .filter((membership) => membership.channelType === 'organization' && membership.role === 'admin' && !membership.hidden)
          .sort((a, b) => a.displayOrder - b.displayOrder)
          .map((membership) => published.find(({ id }) => id === membership.channelId))
          .find(Boolean) ?? published[0];
      return organization ? `/${organization.tenantId}/${organization.slug}` : null;
    },
  },

  shots: [
    {
      id: 'system-page',
      device: 'pcWide',
      path: '/system/tenants',
      out: `${marketing}/system-page`,
      open: async (page) => {
        await openMenu(page);
        await hideDevUi(page);
      },
    },
    {
      id: 'org-page',
      device: 'pc',
      path: '{org}/organization/members',
      out: `${marketing}/org-page`,
      open: async (page) => {
        await membersFilled(page);
        await tidyHeader(page);
        await hideDevUi(page);
      },
    },
    {
      id: 'settings',
      device: 'pc',
      path: '/account',
      out: `${marketing}/settings`,
      // The sign-in methods look the same on any database; the sessions card gains a row with every run.
      // With MFA on, this margin ends the frame below the next card's description, above its empty state.
      open: async (page) => {
        // The scroll spy's anchor sits above its section: the section is its parent
        await page.locator('#spy-authentication').evaluate((anchor: HTMLElement) => {
          const section = anchor.parentElement;
          if (!section) throw new Error('The authentication anchor has no section');
          section.style.scrollMarginTop = '1.5rem';
          section.scrollIntoView({ block: 'start' });
        });
        await hideDevUi(page);
      },
    },
    {
      id: 'docs-operations',
      device: 'pc',
      path: '/docs/operations/table',
      out: `${marketing}/docs-operations`,
      // Hides Module: it reads "auth" down the first screen and runs past the right edge at 1280px.
      // The pencil beside "Documentation" is the pages shortcut only a system admin gets.
      open: async (page) => {
        await page.locator('.dg-row').first().waitFor();
        await page.locator('button[data-view-menu]').click();
        await page.getByRole('menuitemcheckbox', { name: 'Module' }).click();
        await page.keyboard.press('Escape');
        await page.getByRole('menu').waitFor({ state: 'hidden' });
        await page.locator('a[href="/docs/pages"]').evaluateAll((elements: HTMLElement[]) => {
          for (const element of elements) element.style.visibility = 'hidden';
        });
        await hideDevUi(page);
      },
    },
    {
      id: 'hero-menu',
      device: 'phone',
      path: '{org}/organization/members',
      out: `${marketing}/hero-menu`,
      // On a phone the menu covers the page and opens on the current organization, with no keep-open preference.
      // The phone table shows name and role only: `membersFilled` would wait for a column it never renders.
      open: async (page) => {
        await page.locator('.dg-row').first().waitFor();
        await tidyHeader(page);
        await openMenuSheet(page);
        await page.locator('#nav-sheet').waitFor();
        await foldHidden(page);
        await hideDevUi(page);
      },
    },
    {
      // The page under `hero-menu`, which the hero's menu sheet slides in over
      id: 'hero-page',
      device: 'phone',
      path: '{org}/organization/members',
      out: `${marketing}/hero-page`,
      open: async (page) => {
        await page.locator('.dg-row').first().waitFor();
        await tidyHeader(page);
        await hideDevUi(page);
      },
    },
    {
      id: 'readme',
      device: 'pcWide',
      path: '{org}/organization/members',
      out: `${marketing}/readme-screenshot`,
      open: async (page) => {
        await membersFilled(page);
        await openMenu(page);
        await tidyHeader(page);
        await hideDevUi(page);
      },
    },
    {
      // The `index.html` link preview, which shows the `readme` shot: a full run writes that shot first.
      id: 'thumbnail',
      device: 'card',
      path: '/thumbnail',
      out: 'frontend/public/thumbnail',
      mode: 'dark',
      format: 'jpg',
      open: async (page) => {
        await page.locator('main img').evaluate((image: HTMLImageElement) => image.decode());
        await hideDevUi(page);
      },
    },
    // The image a shared file's link previews with, one per kind: never the file itself, which a chat would copy.
    ...fileKindNames.map((kind) => ({
      id: `link-preview-${kind}`,
      device: 'card' as const,
      path: `/thumbnail?file=${kind}`,
      out: `frontend/public/static/link-previews/${kind}`,
      mode: 'dark' as const,
      format: 'jpg' as const,
      open: async (page: Page) => {
        await hideDevUi(page);
      },
    })),
  ],
});
