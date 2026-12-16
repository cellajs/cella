// review:reviewed by:flipvanhaaren (2026-12-16, 6adeffa1)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Progress } from '~/modules/ui/progress';

/** Shows the completion progress of a task, typically as a progress bar. */
const meta = {
  title: 'ui/Progress',
  component: Progress,
  tags: ['autodocs'],
  argTypes: {},
  args: { 'aria-label': 'Progress', value: 30, max: 100 },
} satisfies Meta<typeof Progress>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Indeterminate: Story = { args: { value: undefined } };

export const Completed: Story = { args: { value: 100 } };
