// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Dropdowner } from '~/modules/common/dropdowner/dropdowner';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { Sheeter } from '~/modules/common/sheeter/sheeter';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { withApp } from '~/stories/with-app';

function DropdownOpener() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <button ref={triggerRef} type="button" onClick={() => dropdowner.getState().create(<p>Assignees</p>, { id: 'assignees', triggerRef })}>
      Assign
    </button>
  );
}

function SheetWithDropdown() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => sheeter.getState().create(<DropdownOpener />, { id: 'task', side: 'right', title: 'Task', triggerRef })}
      >
        Open task
      </button>
      <Sheeter />
      <Dropdowner />
    </>
  );
}

/** A dropdown opened from a sheet. */
const meta = {
  title: 'common/dropdowner/Dropdowner',
  component: SheetWithDropdown,
  decorators: [withApp],
  beforeEach: () => {
    dropdowner.setState({ dropdowns: [], lastRemovedTrigger: null, lastRemovedAt: 0 });
    sheeter.setState({ sheets: [] });
  },
} satisfies Meta<typeof SheetWithDropdown>;

export default meta;
type Story = StoryObj<typeof meta>;

const body = () => within(document.body);

export const PressOutsideOverSheet: Story = {
  name: 'A press outside closes the dropdown, a second one the sheet under it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Open task' }));
    await userEvent.click(await body().findByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(body().getByText('Assignees')).toBeVisible());

    const backdrop = () => document.querySelector<HTMLElement>('[data-slot="sheet-overlay"]') ?? document.body;
    await userEvent.click(backdrop());
    await waitFor(() => expect(body().queryByText('Assignees')).toBeNull());
    await expect(sheeter.getState().get('task')).toBeDefined();

    await userEvent.click(backdrop());
    await waitFor(() => expect(sheeter.getState().get('task')).toBeUndefined());
  },
};
