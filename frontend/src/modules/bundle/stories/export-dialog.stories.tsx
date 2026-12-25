// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import type { ReactNode } from 'react';
import { expect, fn, userEvent, within } from 'storybook/test';
import { locales } from '~/lib/i18n-locales';
import { ExportConfirmStop, ExportForm, ExportPacked, ExportRunning, ExportSaved } from '~/modules/bundle/on-demand/export-dialog';
import type { EntityRoute } from '~/modules/entities/channel-route';
import { withApp } from '~/stories/with-app';

const name = 'Sleek Aluminum Car P5brlw 2026-12-01';
const noGaps = { filesLeftOut: 0, failedRows: 0 };
const route = { to: '/', params: {}, search: {} } satisfies EntityRoute;

/** One state as the dialog shows it: its title above, in the dialog's width. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="bg-background flex w-lg max-w-full flex-col gap-4 rounded-lg border p-4">
      <h2 className="font-semibold">Export Sleek Aluminum Car P5brlw</h2>
      {children}
    </section>
  );
}

const form = (props: Partial<Parameters<typeof ExportForm>[0]> = {}) => (
  <Frame>
    <ExportForm level="documents" onLevelChange={fn()} filesOff={null} name={name} onNameChange={fn()} onExport={fn()} {...props} />
  </Frame>
);

/** The export dialog's views, each rendered alone: at rest, with the files level off, during and after a run. */
const meta = {
  title: 'bundle/ExportDialog',
  decorators: [withApp],
  beforeEach: () => {
    // The app's English texts: the dialog's sentences are what these stories show
    for (const [namespace, resources] of Object.entries(locales.en)) i18n.addResourceBundle('en', namespace, resources, true, true);
    return () => {
      for (const namespace of Object.keys(locales.en)) i18n.removeResourceBundle('en', namespace);
      onlineManager.setOnline(true);
    };
  },
  parameters: { layout: 'centered' },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AtRest: Story = {
  render: () => form(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const levels = canvas.getAllByRole('radio');
    await expect(levels).toHaveLength(3);
    await expect(levels[1]).toBeChecked();
    // The title gives the accessible name and the hint the description: a screen reader hears the hint once
    await expect(levels[1]).toHaveAccessibleName('Data and documents');
    await expect(levels[1]).toHaveAccessibleDescription(i18n.t('c:export.level.documents.text'));
    await expect(canvas.getByText('.zip')).toBeVisible();
  },
};

const onExport = fn();

export const NameWithZip: Story = {
  beforeEach: () => {
    onExport.mockClear();
  },
  render: () => form({ name: 'Roadmap.ZIP ', onExport }),
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: /Export/ }));
    await expect(onExport).toHaveBeenCalledWith('Roadmap');
  },
};

export const MayNotStore: Story = {
  render: () => form({ filesOff: 'c:export.files_not_allowed.text' }),
  play: async ({ canvasElement }) => {
    const files = within(canvasElement).getAllByRole('radio')[2];
    await expect(files).toHaveAttribute('aria-disabled', 'true');
    await expect(within(canvasElement).getByText(i18n.t('c:export.files_not_allowed.text'))).toBeVisible();
  },
};

export const CannotPack: Story = { render: () => form({ filesOff: 'c:export.files_unavailable.text' }) };

export const Offline: Story = {
  beforeEach: () => {
    onExport.mockClear();
    onlineManager.setOnline(false);
  },
  render: () => form({ onExport }),
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', { name: /Export/ });
    await expect(button).toBeEnabled();
    await userEvent.click(button);
    await expect(onExport).not.toHaveBeenCalled();
  },
};

export const Rejected: Story = {
  render: () => form({ alert: { rejection: { source: 'plan', reason: 'too_many_text_entries' } } }),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/Choose Data/)).toBeVisible();
  },
};

export const Stopped: Story = { render: () => form({ alert: { stopped: true } }) };

export const Reading: Story = {
  render: () => (
    <Frame>
      <ExportRunning progress={{ phase: 'reading', entityType: 'attachment', rows: 151 }} onCancel={fn()} />
    </Frame>
  ),
};

export const Zipping: Story = {
  render: () => (
    <Frame>
      <ExportRunning progress={{ phase: 'zipping', done: 64, total: 178 }} onCancel={fn()} />
    </Frame>
  ),
};

export const Sending: Story = {
  render: () => (
    <Frame>
      <ExportRunning progress={{ phase: 'uploading', volume: 2, volumes: 3, done: 140, total: 400 }} onCancel={fn()} />
    </Frame>
  ),
};

export const ConfirmStop: Story = {
  render: () => (
    <Frame>
      <ExportConfirmStop onStop={fn()} onContinue={fn()} />
    </Frame>
  ),
};

export const Saved: Story = {
  render: () => (
    <Frame>
      <ExportSaved gaps={noGaps} />
    </Frame>
  ),
};

export const SavedWithGap: Story = {
  render: () => (
    <Frame>
      <ExportSaved gaps={{ filesLeftOut: 0, failedRows: 2 }} />
    </Frame>
  ),
};

export const HandedOver: Story = {
  render: () => (
    <Frame>
      <ExportPacked status="building" route={route} gaps={{ filesLeftOut: 3, failedRows: 0 }} />
    </Frame>
  ),
};

export const Ready: Story = {
  render: () => (
    <Frame>
      <ExportPacked status="ready" route={route} gaps={noGaps} />
    </Frame>
  ),
};

export const Failed: Story = {
  render: () => (
    <Frame>
      <ExportPacked status="failed" route={route} gaps={noGaps} />
    </Frame>
  ),
};

export const Unlisted: Story = {
  render: () => (
    <Frame>
      <ExportPacked status="unlisted" route={route} gaps={noGaps} />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('This export is no longer listed.')).toBeVisible();
    await expect(canvas.getAllByRole('button')).toHaveLength(1);
    await expect(canvas.queryByRole('link')).toBeNull();
  },
};
