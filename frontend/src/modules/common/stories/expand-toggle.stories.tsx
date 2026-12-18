// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { ExpandToggle } from '~/modules/common/data-table/tree/expand-toggle';

/** Tree-table toggle: solid connectors on inner levels, thin lines and hollow bullets on the deepest allowed level. */
const meta = {
  title: 'common/ExpandToggle',
  component: ExpandToggle,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  argTypes: {
    depth: { control: { type: 'number', min: 0, max: 4 } },
    rowHeight: { control: { type: 'number', min: 30, max: 120 } },
    maxDepth: { control: { type: 'number', min: 1, max: 6 } },
    isExpanded: { control: 'boolean' },
    hasChildren: { control: 'boolean' },
    isLastChild: { control: 'boolean' },
    parentIsLastChild: { control: 'boolean' },
  },
  args: {
    isExpanded: false,
    hasChildren: true,
    rowHeight: 60,
    depth: 0,
    isLastChild: false,
    parentIsLastChild: false,
    joinsToggleAbove: false,
    joinsToggleBelow: false,
    maxDepth: 3,
    onToggle: () => {},
  },
  decorators: [
    (Story) => (
      <div style={{ width: 36, height: 60 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ExpandToggle>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Root row with an expandable subtree: chevron only, no connectors. */
export const Root: Story = {};

/** Root row with no children: renders nothing at depth 0. */
export const RootLeaf: Story = { args: { hasChildren: false } };

/** Inner row with children: solid 2px connectors. */
export const InnerExpanded: Story = { args: { depth: 1, isExpanded: true, hasChildren: true } };

/** Inner leaf row: a filled bullet on the centered track. */
export const InnerLeaf: Story = { args: { depth: 1, hasChildren: false } };

/** Deepest leaf row: thin lines and a hollow bullet on the deeper track. */
export const DeepestLeaf: Story = { args: { depth: 2, hasChildren: false, maxDepth: 3 } };

/** Deepest row that is also the last child: no connector below it. */
export const DeepestLeafLastChild: Story = { args: { depth: 2, hasChildren: false, isLastChild: true, maxDepth: 3 } };

/** Deepest row whose parent is a last child: the depth-1 trunk does not continue. */
export const DeepestParentIsLast: Story = { args: { depth: 2, hasChildren: false, parentIsLastChild: true, maxDepth: 3 } };

export const ShouldFireOnToggle: Story = {
  name: 'when chevron clicked, should call onToggle',
  tags: ['!dev', '!autodocs'],
  args: { depth: 1, hasChildren: true },
  render: function Render(args) {
    const [calls, setCalls] = useState(0);
    return (
      <div data-testid="toggle-host" data-calls={calls}>
        <ExpandToggle {...args} onToggle={() => setCalls((c) => c + 1)} />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const button = await canvas.findByRole('button', { name: /collapse|expand/i });
    await userEvent.click(button);
    await userEvent.click(button, { delay: 50 });
    const host = await canvas.findByTestId('toggle-host');
    expect(host.dataset.calls).toBe('2');
  },
};
