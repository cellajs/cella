// review:reviewed by:flipvanhaaren (2026-12-16, dc88093e)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent } from 'storybook/test';
import { Label } from '~/modules/ui/label';
import { Switch } from '~/modules/ui/switch';

/** A control the user toggles between checked and not checked. */
const meta: Meta<typeof Switch> = {
  title: 'ui/Switch',
  component: Switch,
  tags: ['autodocs'],
  argTypes: {},
  parameters: { layout: 'centered' },
  render: (args) => (
    <div className="flex items-center gap-2">
      <Switch {...args} />
      <Label htmlFor={args.id}>Airplane Mode</Label>
    </div>
  ),
} satisfies Meta<typeof Switch>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = { args: { id: 'default-switch' } };

export const Disabled: Story = { args: { id: 'disabled-switch', disabled: true } };

/** Use the `size` prop for a smaller switch in dense lists. */
export const Small: Story = { args: { id: 'small-switch', size: 'sm' } };

export const ShouldToggle: Story = {
  name: 'when clicking the switch, should toggle it on and off',
  tags: ['!dev', '!autodocs'],
  play: async ({ canvas, step }) => {
    const switchBtn = await canvas.findByRole('switch');

    await step('toggle the switch on', async () => {
      await userEvent.click(switchBtn);
      await expect(switchBtn).toBeChecked();
    });

    await step('toggle the switch off', async () => {
      await userEvent.click(switchBtn);
      await expect(switchBtn).not.toBeChecked();
    });
  },
};
