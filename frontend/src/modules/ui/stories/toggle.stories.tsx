// review:reviewed by:flipvanhaaren (2026-12-16, 1fff3233)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { BoldIcon, ItalicIcon } from 'lucide-react';
import { Toggle } from '~/modules/ui/toggle';

/** A two-state button that can be either on or off. */
const meta: Meta<typeof Toggle> = {
  title: 'ui/Toggle',
  component: Toggle,
  tags: ['autodocs'],
  argTypes: {
    children: { control: { disable: true } },
  },
  args: {
    children: <BoldIcon className="size-4" />,
    'aria-label': 'Toggle bold',
  },
  parameters: { layout: 'centered' },
};
export default meta;

type Story = StoryObj<typeof Toggle>;

export const Default: Story = {};

/** Text beside the icon labels the toggle. */
export const WithText: Story = {
  render: (args) => (
    <Toggle {...args}>
      <ItalicIcon className="mr-2 size-4" />
      Italic
    </Toggle>
  ),
  args: { 'aria-label': 'Toggle italic' },
};

/** The `sm` size suits interfaces that need compact elements. */
export const Small: Story = { args: { size: 'sm' } };

export const Disabled: Story = { args: { disabled: true } };
