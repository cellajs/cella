// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import i18n from 'i18next';
import type { ReactNode } from 'react';
import { appConfig, hierarchy } from 'shared';
import { unboundColumns } from 'shared/testing/unbound-columns';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { AttachmentsTableBar } from '~/modules/attachment/table/attachments-bar';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { Dropdowner } from '~/modules/common/dropdowner/dropdowner';
import type { EnrichedChannel } from '~/modules/entities/types';
import { meKeys } from '~/modules/me/query';
// The members bar reads organization query keys, which this module registers.
import '~/modules/organization/query';
import { MembersTableBar } from '~/modules/memberships/members-table/members-bar';
// The members bar's invitation count reads the organization detail key, which this import registers as the app's boot does.
import '~/modules/organization/query';
import { PagesTableBar } from '~/modules/page/table/pages-table';
import { SubmissionsTableBar } from '~/modules/submissions/table/submissions-bar';
import { TenantsTableBar } from '~/modules/tenants/table/tenants-bar';
import { pendingSystemInvitesQueryOptions } from '~/modules/user/query';
import { UsersTableBar } from '~/modules/user/table/users-bar';
import { userStore } from '~/modules/user/user-store';
import { withApp } from '~/stories/with-app';

// Bars read their count from this cached list; the stand-in rows hold only the fields the bars read.
const listKey = ['story', 'list'];
const rows = [
  { id: 'r1', name: 'One', email: 'one@example.com', kind: 'waitlist', invited: false, createdBy: null },
  { id: 'r2', name: 'Two', email: 'two@example.com', kind: 'waitlist', invited: true, createdBy: null },
];
// The attachment bar asks the permission engine per row: rows carry an org-homed attachment's id and host columns.
const attachmentIds = hierarchy.ancestorIdsHomedAt('attachment', 'organization', { id: 'org-1' });
const attachmentRows = rows.map((row) => ({ ...row, entityType: 'attachment', ...attachmentIds, ...unboundColumns('attachment') }));
const memberships = {
  results: [{ channelType: 'organization', channelId: 'org-1', organizationId: 'org-1', role: hierarchy.getMostPrivilegedRole('organization') }],
};
// Holds only the fields the bars read; the cast skips the rest of the enriched row.
const channel = {
  id: 'org-1',
  entityType: 'organization',
  tenantId: 'tenant-1',
  organizationId: 'org-1',
} as unknown as EnrichedChannel;
// The attachments bar offers an upload only in a channel type the app uploads into.
const uploadsHere = appConfig.attachmentUploadTargets.some((type) => type === channel.entityType);

interface BarArgs {
  q?: string;
  role?: string;
  selected?: typeof rows;
  ownsPage?: boolean;
  canUpdate?: boolean;
  setSearch: (values: Record<string, unknown>) => void;
  clearSelection: () => void;
  bar: 'users' | 'tenants' | 'submissions' | 'members' | 'attachments' | 'pages';
}

/** The search values each bar's table resets, as the table builds its filters. */
const resets = {
  users: { q: '', role: undefined, accounts: [] },
  tenants: { q: '', kind: [] },
  members: { q: '', role: undefined },
  submissions: { q: '' },
  attachments: { q: '' },
  pages: { q: '' },
} satisfies Record<BarArgs['bar'], Record<string, unknown>>;

// The view menu opens through the dropdowner, which the story mounts beside the bar
function Bar(args: BarArgs) {
  return (
    <>
      <Dropdowner />
      <BarFor {...args} />
    </>
  );
}

function BarFor({ bar, q, role, selected = [], ownsPage = true, canUpdate = true, setSearch, clearSelection }: BarArgs): ReactNode {
  const filters = tableBarFilters({ searchVars: { q, role }, setSearch, reset: resets[bar] });
  // The bars take generated row types; the stand-in rows carry only what the bars read.
  const common = {
    queryKey: listKey,
    columnState: { columns: [], setColumns: () => {}, hidesDefaultColumn: false },
    filters,
    setSearch,
    selection: { rows: selected as never[], rowKeys: new Set(selected.map(({ id }) => id)), onChange: () => {}, clear: clearSelection },
  };
  // A list filter's search param always parses to an array, empty when nothing is picked.
  const searchVars = { q, role, kind: [], kinds: [], accounts: [], limit: 20 } as never;

  if (bar === 'users') return <UsersTableBar {...common} searchVars={searchVars} />;
  if (bar === 'tenants') return <TenantsTableBar {...common} searchVars={searchVars} />;
  if (bar === 'submissions') return <SubmissionsTableBar {...common} searchVars={searchVars} />;
  if (bar === 'members') return <MembersTableBar {...common} searchVars={searchVars} channel={channel} ownsPage={ownsPage} canUpdate={canUpdate} />;
  if (bar === 'attachments') return <AttachmentsTableBar {...common} searchVars={searchVars} channel={channel} />;
  return (
    <PagesTableBar total={2} searchVars={{ q }} filters={filters} columnState={{ columns: [], setColumns: () => {}, hidesDefaultColumn: false }} />
  );
}

/** The bar above each entity table, with its count, search, actions, view menu and selection bar. */
const meta = {
  title: 'common/data-table/TableBarShell',
  component: Bar,
  decorators: [withApp],
  beforeEach: () => {
    // Story tests run without translations; the counts read these two keys.
    i18n.addResourceBundle(
      'en',
      'c',
      { resource_count: '{{count}} {{resource, lowercase}}', resource_count_found: '{{count}} {{resource, lowercase}} found' },
      true,
      true,
    );
    userStore.setState({ user: { id: 'me' } as never });
    return () => {
      i18n.removeResourceBundle('en', 'c');
      userStore.setState({ user: null });
    };
  },
  parameters: {
    app: {
      queryData: [
        [listKey, { results: rows, totalSize: 2 }],
        [meKeys.memberships, memberships],
        [pendingSystemInvitesQueryOptions().queryKey, { count: 0 }],
      ],
    },
  },
  args: { setSearch: fn(), clearSelection: fn(), bar: 'users' },
} satisfies Meta<typeof Bar>;

export default meta;
type Story = StoryObj<typeof meta>;

const body = () => within(document.body);
const searchInput = (canvasElement: HTMLElement, name: string) => canvasElement.querySelector(`input[name="${name}"]`) as HTMLInputElement | null;
const hasIcon = (element: HTMLElement, icon: string) => !!element.querySelector(`.lucide-${icon}`);

async function expectReset(canvasElement: HTMLElement, args: BarArgs, reset: Record<string, unknown>) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'clear_search' }));
  await expect(args.setSearch).toHaveBeenCalledWith(reset);
}

export const UsersFiltered: Story = {
  args: { bar: 'users', q: 'ada', role: 'admin', selected: rows },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(searchInput(canvasElement, 'userSearch')).not.toBeNull();
    // The action stays while a search filters
    await expect(canvas.getByRole('button', { name: 'invite' })).toBeInTheDocument();
    await expect(hasIcon(canvasElement, 'sliders-horizontal')).toBe(false);
    await expect(hasIcon(canvasElement, 'expand')).toBe(true);
    await expect(await body().findByRole('button', { name: 'delete' })).toBeInTheDocument();
    // The embedded invite dialog mounts into an empty container right after the bar.
    await expect(canvasElement.querySelector('div.empty\\:hidden')).not.toBeNull();

    await expectReset(canvasElement, args, resets.users);
  },
};

export const UsersSearch: Story = {
  args: { bar: 'users' },
  play: async ({ canvasElement, args }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'invite' })).toBeInTheDocument();

    const input = searchInput(canvasElement, 'userSearch');
    if (!input) throw new Error('no search input');
    await userEvent.type(input, 'ada');
    await waitFor(() => expect(args.setSearch).toHaveBeenCalledWith({ q: 'ada' }));
  },
};

export const SubmissionsExport: Story = {
  args: { bar: 'submissions', selected: rows },
  play: async ({ canvasElement }) => {
    await expect(searchInput(canvasElement, 'submissionSearch')).not.toBeNull();
    // Only the first row still waits for an invite, so the invite action shows a badge of one.
    await expect(await body().findByRole('button', { name: /invite/ })).toBeInTheDocument();
    await expect(body().getByRole('button', { name: 'delete' })).toBeInTheDocument();

    await userEvent.click(canvasElement.querySelector('.lucide-sliders-horizontal')?.closest('button') as HTMLElement);
    const menu = await body().findByRole('menu');
    await expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
    await expect(within(menu).queryByText('2 selected')).toBeNull();
    await userEvent.keyboard('{Escape}');
  },
};

export const MembersPage: Story = {
  args: { bar: 'members', selected: rows },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(searchInput(canvasElement, 'memberSearch')).not.toBeNull();
    await expect(canvas.getByRole('button', { name: 'invite' })).toBeInTheDocument();
    await expect(hasIcon(canvasElement, 'sliders-horizontal')).toBe(true);
    await expect(hasIcon(canvasElement, 'expand')).toBe(true);
    await expect(await body().findByRole('button', { name: 'remove' })).toBeInTheDocument();
    await expect(canvasElement.querySelector('div.empty\\:hidden')).not.toBeNull();
  },
};

export const MembersSheet: Story = {
  args: { bar: 'members', ownsPage: false },
  play: async ({ canvasElement }) => {
    await expect(hasIcon(canvasElement, 'sliders-horizontal')).toBe(false);
    await expect(hasIcon(canvasElement, 'expand')).toBe(false);
  },
};

export const MembersReadOnly: Story = {
  args: { bar: 'members', canUpdate: false, q: 'x' },
  play: async ({ canvasElement, args }) => {
    await expect(within(canvasElement).queryByRole('button', { name: 'invite' })).toBeNull();
    await expect(hasIcon(canvasElement, 'sliders-horizontal')).toBe(false);
    await expectReset(canvasElement, args, { q: '', role: undefined });
  },
};

export const Attachments: Story = {
  args: { bar: 'attachments', selected: attachmentRows },
  play: async ({ canvasElement }) => {
    await expect(searchInput(canvasElement, 'attachmentSearch')).not.toBeNull();
    await expect(within(canvasElement).queryByRole('button', { name: 'upload' }) !== null).toBe(uploadsHere);
    await expect(hasIcon(canvasElement, 'expand')).toBe(true);
    await expect(hasIcon(canvasElement, 'sliders-horizontal')).toBe(false);
    await expect(await body().findByRole('button', { name: 'delete' })).toBeInTheDocument();
    // With rows in the list the edit hint shows below the bar.
    await expect(await within(canvasElement).findByText('edit_attachment.text')).toBeVisible();
  },
};

export const AttachmentsFiltered: Story = {
  args: { bar: 'attachments', q: 'x' },
  play: async ({ canvasElement, args }) => {
    await expect(within(canvasElement).queryByRole('button', { name: 'upload' }) !== null).toBe(uploadsHere);
    await expect(hasIcon(canvasElement, 'expand')).toBe(true);
    await expectReset(canvasElement, args, { q: '' });
  },
};

export const Tenants: Story = {
  args: { bar: 'tenants', q: 'x' },
  play: async ({ canvasElement, args }) => {
    await expect(searchInput(canvasElement, 'tenantSearch')).not.toBeNull();
    await expectReset(canvasElement, args, resets.tenants);
  },
};

export const Pages: Story = {
  args: { bar: 'pages', q: 'x' },
  play: async ({ canvasElement, args }) => {
    await expect(searchInput(canvasElement, 'pageSearch')).not.toBeNull();
    await expect(within(canvasElement).getByText('2 page found')).toBeVisible();
    await expectReset(canvasElement, args, { q: '' });
  },
};
