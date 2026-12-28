// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import type { MembershipBase } from 'sdk';
import { appConfig, hierarchy, recordFromKeys, roles } from 'shared';
import { expect, within } from 'storybook/test';
import {
  ChannelTile,
  ChannelTileBanner,
  ChannelTileCard,
  ChannelTileDescription,
  ChannelTileFooter,
  ChannelTileHeading,
  ChannelTileMemberCount,
  ChannelTileMembers,
  ChannelTileMembership,
  ChannelTileParentChip,
  ChannelTileRow,
  ChannelTileStats,
} from '~/modules/entities/entity-grid';
import type { ChannelTileEntity } from '~/modules/entities/types';
import { meKeys } from '~/modules/me/query';
import { Button } from '~/modules/ui/button';
import { withApp } from '~/stories/with-app';

/** Previews show the most privileged organization role; most members hold the default one. */
const mostPrivileged = hierarchy.getMostPrivilegedRole('organization');
const leastRole = hierarchy.getLeastPrivilegedRole('organization');
const postType = appConfig.memberCountProductTypes[0];

const previews = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing'].map((name, index) => ({
  id: `user-${index}`,
  slug: `user-${index}`,
  name,
  thumbnailUrl: null,
  entityType: 'user' as const,
}));

/** A row as a list returns it with `include=counts,members`. */
const organization: ChannelTileEntity = {
  id: 'org-1',
  entityType: 'organization',
  slug: 'northwind',
  name: 'Northwind',
  createdAt: '2026-01-10T09:00:00Z',
  updatedAt: null,
  thumbnailUrl: null,
  bannerUrl: null,
  archived: false,
  expiresAt: null,
  publishedAt: '2026-01-10T09:00:00Z',
  included: {
    counts: {
      membership: { ...recordFromKeys(roles.all, () => 41), [mostPrivileged]: 7, pending: 2, total: 48 },
      entities: { [postType]: 12 },
      entitiesSelf: {},
      activity: { [postType]: { created: Date.parse('2026-10-01T12:00:00Z'), updated: null } },
    },
    members: previews,
  },
};

const joined = { app: { queryData: [[meKeys.memberships, { results: [{ channelId: 'org-1', role: mostPrivileged } as MembershipBase] }]] } };
const invited = { app: { queryData: [[meKeys.invites, { results: [{ entity: { id: 'org-1' } }] }]] } };
const parent = { ...organization, id: 'org-parent', slug: 'contoso', name: 'Contoso' };

/** Each part reads the row from `ChannelTileCard`; a module composes its own tile from the parts. */
const meta = {
  title: 'entities/ChannelTile',
  component: ChannelTile,
  decorators: [
    withApp,
    (Story) => (
      <div className="max-w-sm">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: 'padded' },
  args: { entity: organization },
} satisfies Meta<typeof ChannelTile>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole('link', { name: /Northwind/ })).toBeInTheDocument();
    // Three previews of the seven most privileged members
    await expect(canvas.getByText('+4')).toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: /leave/ })).toBeNull();
  },
};

export const Joined: Story = {
  parameters: joined,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: /leave/ })).toBeInTheDocument();
  },
};

/** On another user's profile the viewer's own membership stays out of the tile. */
export const OfAnotherUser: Story = {
  parameters: joined,
  args: { membership: null },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole('button', { name: /leave/ })).toBeNull();
  },
};

export const Invited: Story = {
  parameters: invited,
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('pending')).toBeInTheDocument();
  },
};

export const Draft: Story = {
  args: { entity: { ...organization, publishedAt: null } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('draft')).toBeInTheDocument();
  },
};

/** Counts from a thousand up are compact, the +N bubble on the banner included. */
export const LargeCounts: Story = {
  args: {
    entity: {
      ...organization,
      included: {
        members: previews,
        counts: {
          membership: { ...recordFromKeys(roles.all, () => 1407), [mostPrivileged]: 1203, pending: 2, total: 2610 },
          entities: { [postType]: 21_312 },
          entitiesSelf: {},
          activity: { [postType]: { created: Date.parse('2026-10-01T12:00:00Z'), updated: null } },
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('2.6K')).toBeInTheDocument();
    await expect(canvas.getByText('+1.2K')).toBeInTheDocument();
    await expect(canvas.getByText(/^21K/)).toBeInTheDocument();
    await expect(canvas.queryByText(/2610|1200|21312/)).toBeNull();
  },
};

/** A module's own tile: a counted role, a parent chip, a description and a join action for non-members. */
export const Composed: Story = {
  args: { entity: { ...organization, description: '<p>Supplies <b>everything</b> &amp; more.</p>' } },
  render: ({ entity }) => (
    <ChannelTileCard entity={entity}>
      <ChannelTileBanner
        overlay={
          <>
            <ChannelTileMembers />
            <ChannelTileParentChip parent={parent} />
          </>
        }
      >
        <ChannelTileHeading meta={<ChannelTileStats />} />
      </ChannelTileBanner>
      <ChannelTileFooter>
        <ChannelTileDescription />
        <ChannelTileMembership fallback={<Button variant="outline">Join</Button>} />
        <ChannelTileMemberCount countRole={leastRole} />
      </ChannelTileFooter>
    </ChannelTileCard>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole('link', { name: /in_channel/ })).toBeInTheDocument();
    await expect(canvas.getByText('Supplies everything & more.')).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Join' })).toBeInTheDocument();
  },
};

/** A banner-less row whose avatar and meta line come from the module. */
export const Compact: Story = {
  render: ({ entity }) => (
    <ChannelTileCard entity={entity}>
      <ChannelTileRow>
        <ChannelTileHeading
          leading={<div className="flex size-10 items-center justify-center rounded-md border text-xs">3</div>}
          meta={<span className="text-muted-foreground truncate text-sm">Roadmap, Website, Support</span>}
        />
      </ChannelTileRow>
    </ChannelTileCard>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole('link', { name: /Northwind/ })).toBeInTheDocument();
    await expect(canvas.getByText('Roadmap, Website, Support')).toBeInTheDocument();
  },
};
