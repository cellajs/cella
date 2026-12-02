import type { Meta, StoryObj } from '@storybook/react-vite';
import i18n from 'i18next';
import type { Bundle } from 'sdk';
import { zUser } from 'sdk/zod.gen';
import { expect, userEvent, within } from 'storybook/test';
import { locales } from '~/lib/i18n-locales';
import { BundlesCard } from '~/modules/bundle/on-demand/bundles-card';
import { bundleQueryKeys } from '~/modules/bundle/query';
import { userStore } from '~/modules/user/user-store';
import { getSchemaDefaults } from '~/query/basic/create-optimistic';
import { withApp } from '~/stories/with-app';

const me = { id: 'me', name: 'Ada', thumbnailUrl: null, kind: 'user' as const, slug: 'ada' };
const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const minutesAgo = new Date(Date.now() - 4 * 60 * 1000).toISOString();
const inAWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

type Volume = Bundle['volumes'][number];

const volume = (state: Volume['state'], fields: Partial<Volume> = {}): Volume => ({
  state,
  fileCount: 120,
  textCount: 340,
  filesMissing: 0,
  bytes: 52_000_000,
  failure: null,
  startedAt: hourAgo,
  ...fields,
});

const bundle = (id: string, name: string, fields: Partial<Bundle>): Bundle => ({
  id,
  entityType: 'bundle',
  tenantId: 't',
  organizationId: 'o',
  name,
  createdAt: hourAgo,
  createdBy: me,
  updatedAt: null,
  updatedBy: null,
  stx: { mutationId: id, sourceId: 'story', fieldTimestamps: {} },
  description: null,
  keywords: '',
  deletedAt: null,
  deletedBy: null,
  public: false,
  seq: 1,
  status: 'draft',
  scope: { entityType: 'organization', id: 'o', name: 'Acme' },
  volumes: [volume('pending')],
  bucketName: 'private',
  keys: {},
  fileCount: 240,
  filesMissing: 0,
  totalBytes: 104_000_000,
  readyAt: null,
  expiresAt: null,
  failure: null,
  ...fields,
});

// A building export refreshes 15 seconds after it shows, and the story's missing API only fails that refresh quietly
const bundles = [
  bundle('b1', 'Acme 2026-12-01', {
    status: 'building',
    volumes: [volume('stored'), volume('uploading', { startedAt: minutesAgo }), volume('pending', { startedAt: null })],
  }),
  bundle('b2', 'Acme 2026-11-30', {
    status: 'ready',
    volumes: [
      volume('stored', { fileCount: 612, bytes: 1_900_000_000 }),
      volume('stored', { fileCount: 591, bytes: 1_900_000_000 }),
      volume('stored', { fileCount: 1, bytes: 310_000_000 }),
    ],
    fileCount: 1204,
    filesMissing: 2,
    totalBytes: 4_110_000_000,
    readyAt: hourAgo,
    expiresAt: inAWeek,
  }),
  bundle('b3', 'Acme 2026-11-28', {
    status: 'ready',
    volumes: [volume('stored')],
    readyAt: hourAgo,
    expiresAt: inAWeek,
  }),
  bundle('b4', 'Acme 2026-11-27', { status: 'failed', volumes: [volume('failed', { failure: 'timeout' })], failure: 'timeout' }),
];

const organization = { id: 'o', tenantId: 't', name: 'Acme', entityType: 'organization' as const };

/** The exports card in an organization's settings: the viewer's stored exports, one per state. */
const meta = {
  title: 'bundle/BundlesCard',
  component: BundlesCard,
  decorators: [withApp],
  args: { organization },
  beforeEach: () => {
    // The app's English texts: each row's status and fact are what these stories show
    for (const [namespace, resources] of Object.entries(locales.en)) i18n.addResourceBundle('en', namespace, resources, true, true);
    userStore.setState({ user: { ...getSchemaDefaults(zUser), id: me.id } });
    return () => {
      for (const namespace of Object.keys(locales.en)) i18n.removeResourceBundle('en', namespace);
      userStore.setState({ user: null });
    };
  },
  parameters: { layout: 'padded', app: { queryData: [[bundleQueryKeys.list.home('o'), { results: bundles, totalSize: bundles.length }]] } },
} satisfies Meta<typeof BundlesCard>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Packing in parts, ready in three parts (opened), ready in one, and failed: each row reads its status and one fact. */
export const EveryState: Story = {
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Acme 2026-11-30')).toBeVisible();
    await expect(canvas.getByText(/Part 2 of 3/)).toBeVisible();

    await step('an export in parts lists each part with its own download', async () => {
      await userEvent.click(canvas.getByText('Acme 2026-11-30'));
      const parts = await canvas.findByRole('list');
      await expect(within(parts).getAllByRole('listitem')).toHaveLength(3);
      await expect(within(parts).getAllByRole('button')).toHaveLength(3);
      await expect(within(parts).getByText(/· 612 files$/)).toBeVisible();
      await expect(within(parts).getByText(/· 1 file$/)).toBeVisible();
      await expect(canvas.queryByText(/Expires/)).toBeNull();
    });

    await step('an export in one part says nothing of parts', async () => {
      await userEvent.click(canvas.getByText('Acme 2026-11-28'));
      await expect(canvas.queryByText(/Part 1 of 1/)).toBeNull();
    });
  },
};

export const Empty: Story = {
  parameters: { app: { queryData: [[bundleQueryKeys.list.home('o'), { results: [], totalSize: 0 }]] } },
};
