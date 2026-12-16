// review:reviewed by:flipvanhaaren (2026-12-16, a2a7f393)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { PlusIcon } from 'lucide-react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '~/modules/ui/tooltip';

/** A popup with information about an element, shown on keyboard focus or mouse hover. */
const meta: Meta<typeof TooltipContent> = {
  title: 'ui/Tooltip',
  component: TooltipContent,
  tags: ['autodocs'],
  argTypes: {
    side: { options: ['top', 'bottom', 'left', 'right'], control: { type: 'radio' } },
    children: { control: 'text' },
  },
  args: { side: 'top', children: 'Add to library' },
  parameters: { layout: 'centered' },
  render: (args) => (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger>
          <PlusIcon className="size-4" />
          <span className="sr-only">Add</span>
        </TooltipTrigger>
        <TooltipContent {...args} />
      </Tooltip>
    </TooltipProvider>
  ),
} satisfies Meta<typeof TooltipContent>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Bottom: Story = { args: { side: 'bottom' } };

export const Left: Story = { args: { side: 'left' } };

export const Right: Story = { args: { side: 'right' } };

export const ShouldShowOnHover: Story = {
  name: 'when hovering over trigger, should show hover tooltip content',
  tags: ['!dev', '!autodocs'],
  play: async ({ canvasElement, step }) => {
    const canvasBody = within(canvasElement.ownerDocument.body);
    const triggerBtn = await canvasBody.findByRole('button', { name: /add/i });

    await step('hover over trigger', async () => {
      await userEvent.hover(triggerBtn);
      await waitFor(
        () => {
          const tooltip = canvasElement.ownerDocument.body.querySelector('[data-slot="tooltip-content"]');
          expect(tooltip).toBeInTheDocument();
          expect(tooltip).toBeVisible();
        },
        { timeout: 1000 },
      );
    });

    await step('unhover trigger', async () => {
      await userEvent.unhover(triggerBtn);
      await waitFor(
        () => {
          const tooltip = canvasElement.ownerDocument.body.querySelector('[data-slot="tooltip-content"]');
          expect(tooltip).not.toBeInTheDocument();
        },
        { timeout: 1000 },
      );
    });
  },
};
