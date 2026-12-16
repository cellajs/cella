// review:reviewed by:flipvanhaaren (2026-12-16, 3c6bdf18)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Slider } from '~/modules/ui/slider';

/** An input where the user selects a value from within a given range. */
const meta = {
  title: 'ui/Slider',
  component: Slider,
  tags: ['autodocs'],
  argTypes: {},
  args: { defaultValue: [33], max: 100, step: 1 },
} satisfies Meta<typeof Slider>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Inverted: Story = {
  args: { style: { direction: 'rtl' } },
};

export const Disabled: Story = { args: { disabled: true } };
