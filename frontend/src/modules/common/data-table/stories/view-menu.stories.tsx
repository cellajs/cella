import type { Meta, StoryObj } from '@storybook/react-vite';
import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { expect, fn, userEvent, within } from 'storybook/test';
import { locales } from '~/lib/i18n-locales';
import { ViewMenu } from '~/modules/common/data-table/view-menu';
import { Dropdowner } from '~/modules/common/dropdowner/provider';
import { withApp } from '~/stories/with-app';

const selected = [{ id: 't1' }, { id: 't2' }];
const onExport = fn();
const fetchRows = fn(async () => ({ results: [], totalSize: 0 }));

/** A View menu whose table exports through its own dialog: one Export group whose item names the format and whose note counts the rows it exports. */
function ZipViewMenu() {
  return (
    <>
      <Dropdowner />
      <ViewMenu export={{ format: 'Zip', selectedRows: selected, count: { count: 151, resource: 'c:attachment' }, onExport }} />
    </>
  );
}

/** A template table's View menu: a CSV of every row, read from the server, and one of the selection, written from memory. */
function MembersTableViewMenu({ count, selectedRows }: { count: number; selectedRows: { id: string }[] }) {
  return (
    <>
      <Dropdowner />
      <ViewMenu columns={[]} export={{ filename: 'members', fetchRows, selectedRows, count: { count, resource: 'c:member' } }} />
    </>
  );
}

const meta = {
  title: 'common/data-table/ViewMenu',
  component: ZipViewMenu,
  decorators: [withApp],
  beforeEach: () => {
    for (const [namespace, resources] of Object.entries(locales.en)) i18n.addResourceBundle('en', namespace, resources, true, true);
    onExport.mockClear();
    return () => {
      for (const namespace of Object.keys(locales.en)) i18n.removeResourceBundle('en', namespace);
      onlineManager.setOnline(true);
    };
  },
} satisfies Meta<typeof ZipViewMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

const openMenu = async (canvasElement: HTMLElement) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: /View/ }));
  return within(await within(document.body).findByRole('menu'));
};

export const ExportGroup: Story = {
  play: async ({ canvasElement, step }) => {
    const menu = await openMenu(canvasElement);
    const items = menu.getAllByRole('menuitem');
    await expect(items.map((item) => item.textContent)).toEqual(['Zip151 attachments', 'Zip2 selected']);

    await step('the first exports every row, the second the selection', async () => {
      await userEvent.click(items[1]);
      await expect(onExport).toHaveBeenCalledWith(selected);
    });
  },
};

export const Offline: Story = {
  beforeEach: () => {
    onlineManager.setOnline(false);
  },
  play: async ({ canvasElement }) => {
    const menu = await openMenu(canvasElement);
    for (const item of menu.getAllByRole('menuitem')) await expect(item).toHaveAttribute('aria-disabled', 'true');
  },
};

export const CsvOffline: Story = {
  render: () => <MembersTableViewMenu count={100} selectedRows={selected} />,
  beforeEach: () => {
    onlineManager.setOnline(false);
  },
  play: async ({ canvasElement }) => {
    const [everyRow, selection] = (await openMenu(canvasElement)).getAllByRole('menuitem');
    await expect(everyRow).toHaveTextContent('CSV100 members');
    await expect(everyRow).toHaveAttribute('aria-disabled', 'true');
    await expect(selection).toHaveTextContent('CSV2 selected');
    await expect(selection).not.toHaveAttribute('aria-disabled', 'true');
  },
};

export const CsvOfNoRows: Story = {
  render: () => <MembersTableViewMenu count={0} selectedRows={[]} />,
  play: async ({ canvasElement }) => {
    const [everyRow] = (await openMenu(canvasElement)).getAllByRole('menuitem');
    await expect(everyRow).toHaveTextContent('CSV0 members');
    await expect(everyRow).toHaveAttribute('aria-disabled', 'true');
  },
};
