// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { type EntityRole, hierarchy } from 'shared';
import { expect, spyOn, userEvent, waitFor } from 'storybook/test';
import { SelectRoleRadio } from '~/modules/common/form-fields/select-role-radio';

/** The organization's default role, `member` in the template; an app may give it another name. */
const memberRole = hierarchy.getLeastPrivilegedRole('organization');
const options = hierarchy.getRoles('organization');

const meta = { title: 'common/SelectRoleRadio', component: SelectRoleRadio, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof SelectRoleRadio
>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: {
    value: undefined,
    onChange: () => {},
    options,
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole | undefined>(undefined);

    return <SelectRoleRadio value={value} onChange={setValue} options={options} />;
  },
};

export const Selected: Story = {
  args: {
    value: 'admin',
    onChange: () => {},
    options,
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole | undefined>('admin');

    return <SelectRoleRadio value={value} onChange={setValue} options={options} />;
  },
};

export const WrappedLayout: Story = {
  args: {
    value: memberRole,
    onChange: () => {},
    options,
    className: 'flex-wrap items-start gap-3',
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole | undefined>(memberRole);

    return (
      <div className="w-72 rounded-lg border p-4">
        <SelectRoleRadio value={value} onChange={setValue} options={options} className="flex-wrap items-start gap-3" />
      </div>
    );
  },
};

export const ShouldSelectRole: Story = {
  name: 'when clicking a role radio, should select it',
  tags: ['!dev', '!autodocs'],
  args: {
    value: undefined,
    onChange: () => {},
    options,
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole | undefined>(undefined);

    return <SelectRoleRadio value={value} onChange={setValue} options={options} />;
  },
  play: async ({ canvas, step }) => {
    const consoleError = spyOn(console, 'error');
    const radios = await canvas.findAllByRole('radio');

    await step('select the first role', async () => {
      await userEvent.click(radios[0]);
      await waitFor(() => expect(radios[0]).toBeChecked());
    });

    await step('select another role', async () => {
      await userEvent.click(radios[1]);
      await waitFor(() => expect(radios[1]).toBeChecked());
      await waitFor(() => expect(radios[0]).not.toBeChecked());
    });

    await step('stay a controlled radio group from no role to a role', async () => {
      await expect(consoleError).not.toHaveBeenCalledWith(expect.stringContaining('changing the uncontrolled value'));
    });
  },
};
