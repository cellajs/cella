// review:reviewed by:flipvanhaaren (2026-12-16, 2e4ee761)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Label } from '~/modules/ui/label';

/** Renders an accessible label associated with controls. */
const meta = {
  title: 'ui/Label',
  component: Label,
  tags: ['autodocs'],
  argTypes: {
    children: { control: { type: 'text' } },
  },
  args: { children: 'Your email address', htmlFor: 'email' },
} satisfies Meta<typeof Label>;

export default meta;

type Story = StoryObj<typeof Label>;

export const Default: Story = {};
