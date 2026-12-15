// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { PencilIcon, TrashIcon } from 'lucide-react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { type EllipsisOption, TableEllipsis } from '~/modules/common/data-table/table-ellipsis';
import { Dropdowner } from '~/modules/common/dropdowner/dropdowner';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';

const onDelete = fn();
const onEdit = fn();

const options: EllipsisOption<{ id: string }>[] = [
  {
    label: 'Edit',
    icon: PencilIcon,
    onSelect: () => {
      dropdowner.getState().remove();
      onEdit();
    },
  },
  {
    label: 'Delete',
    icon: TrashIcon,
    variant: 'destructive',
    confirm: () => ({
      title: 'Delete Acme?',
      content: (
        <DeleteForm
          resource="c:organization"
          pending={false}
          allowOffline
          onDelete={() => {
            onDelete();
            dropdowner.getState().remove();
          }}
        />
      ),
    }),
  },
];

function RowActions() {
  return (
    <>
      <TableEllipsis row={{ id: 'acme' }} tabIndex={0} options={options} />
      <Dropdowner />
    </>
  );
}

/** A row's "…" menu, where Delete opens a confirmation in place: focus starts on Cancel, which steps back. */
const meta = {
  title: 'common/data-table/TableEllipsis',
  component: RowActions,
  parameters: { layout: 'centered' },
  beforeEach: () => {
    onDelete.mockClear();
    onEdit.mockClear();
    dropdowner.setState({ dropdown: null, lastRemovedTrigger: null, lastRemovedAt: 0 });
  },
} satisfies Meta<typeof RowActions>;

export default meta;
type Story = StoryObj<typeof meta>;

const body = () => within(document.body);
const popup = () => document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]');
// The confirmation ignores a press this soon after it appears
const pastArmDelay = () => new Promise((resolve) => setTimeout(resolve, 350));

export const ConfirmWithMouse: Story = {
  name: 'Delete confirms with the mouse, in the same menu',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button'));
    const menu = await body().findByRole('menu');
    await userEvent.click(await body().findByRole('menuitem', { name: /Delete/ }));

    const question = await body().findByRole('group', { name: 'Delete Acme?' });
    await waitFor(() => expect(question).toBeVisible());
    await expect(body().getByRole('menu')).toBe(menu);
    await waitFor(() => expect(body().getByRole('menuitem', { name: /cancel/i })).toHaveFocus());

    await pastArmDelay();
    await userEvent.click(body().getByRole('menuitem', { name: /delete.resource/i }));
    await expect(onDelete).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull());
  },
};

export const ConfirmWithKeyboard: Story = {
  name: 'The keyboard moves through the confirmation, Cancel steps back, Escape closes',
  play: async ({ canvasElement }) => {
    const ellipsis = within(canvasElement).getByRole('button');
    ellipsis.focus();
    await userEvent.keyboard('{Enter}');
    const menu = await body().findByRole('menu');
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Edit'));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Delete'));
    await userEvent.keyboard('{Enter}');

    await body().findByRole('group', { name: 'Delete Acme?' });
    const cancel = body().getByRole('menuitem', { name: /cancel/i });
    await waitFor(() => expect(cancel).toHaveFocus());
    await userEvent.keyboard('{ArrowUp}');
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/delete.resource/i));
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() => expect(cancel).toHaveFocus());

    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(body().queryByRole('group', { name: 'Delete Acme?' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toHaveTextContent('Delete'));
    await expect(body().getByRole('menu')).toBe(menu);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull());
    await expect(onDelete).not.toHaveBeenCalled();
    await waitFor(() => expect(ellipsis).toHaveFocus());
  },
};

export const DoubleClickIsNotAConfirmation: Story = {
  name: 'A double click on Delete does not confirm',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button'));
    await userEvent.dblClick(await body().findByRole('menuitem', { name: /Delete/ }));
    await userEvent.click(await body().findByRole('menuitem', { name: /delete.resource/i }));

    await expect(onDelete).not.toHaveBeenCalled();
    await waitFor(() => expect(body().getByRole('group', { name: 'Delete Acme?' })).toBeVisible());
  },
};

const sampleRights = async () => {
  const rights: number[] = [];
  const start = performance.now();
  while (performance.now() - start < 400) {
    // Read after the frame paints: Floating UI places the resized popup between the frame callback and the paint
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    const rect = popup()?.getBoundingClientRect();
    if (rect) rights.push(rect.right);
  }
  return rights;
};

export const SwapKeepsItsCorner: Story = {
  name: 'The menu turns into the confirmation and back at the corner of its trigger',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button'));
    await body().findByRole('menu');
    // Past the menu's entry zoom, so edges are measured unscaled
    await new Promise((resolve) => setTimeout(resolve, 300));
    const menuRect = popup()?.getBoundingClientRect();

    await userEvent.click(body().getByRole('menuitem', { name: /Delete/ }));
    const grow = await sampleRights();
    await expect(popup()?.getBoundingClientRect().width).toBeGreaterThan(menuRect?.width ?? 0);
    await expect(Math.max(...grow) - Math.min(...grow)).toBeLessThan(1.5);

    await userEvent.click(body().getByRole('menuitem', { name: /cancel/i }));
    const shrink = await sampleRights();
    await expect(popup()?.getBoundingClientRect().width).toBeCloseTo(menuRect?.width ?? 0, 0);
    await expect(Math.max(...shrink) - Math.min(...shrink)).toBeLessThan(1.5);
    await expect(Math.abs((popup()?.getBoundingClientRect().right ?? 0) - (menuRect?.right ?? 0))).toBeLessThan(1.5);
  },
};
