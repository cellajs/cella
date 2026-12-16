// review:reviewed by:flipvanhaaren (2026-12-16, fb55901e)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { fn } from 'storybook/test';
import { CloseButton } from '~/modules/ui/close-button';

const meta = {
  title: 'ui/CloseButton',
  component: CloseButton,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  args: { onClick: fn() },
} satisfies Meta<typeof CloseButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Micro: Story = { args: { size: 'icon-micro' } };
