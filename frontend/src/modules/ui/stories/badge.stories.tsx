// review:reviewed by:flipvanhaaren (2026-12-16, 875011a7)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Badge } from '~/modules/ui/badge';

/** Displays a badge or a component that looks like a badge. */
const meta = {
  title: 'ui/Badge',
  component: Badge,
  tags: ['autodocs'],
  argTypes: { children: { control: 'text' } },
  args: { children: 'Badge' },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof Badge>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Use the `secondary` badge for less urgent information that blends into the interface. */
export const Secondary: Story = { args: { variant: 'secondary' } };

/** Use the `success` badge for positive statuses, confirmations or successful actions. */
export const Success: Story = { args: { variant: 'success' } };

/** Use the `destructive` badge for errors, alerts or anything that needs immediate attention. */
export const Destructive: Story = { args: { variant: 'destructive' } };

/** Use the `outline` badge to overlay content without obscuring interface details. */
export const Outline: Story = { args: { variant: 'outline' } };

const badgeVariantNames = ['default', 'brand', 'destructive', 'success', 'warning', 'secondary', 'outline'] as const;

/** Every badge variant in soft and solid fill, side by side, to catch soft text losing the cascade. */
export const VariantMatrix: Story = {
  parameters: { controls: { disable: true }, layout: 'padded' },
  render: () => (
    <div className="flex flex-col gap-4">
      {([true, false] as const).map((soft) => (
        <div key={String(soft)} className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs font-medium uppercase">{soft ? 'soft' : 'solid'}</p>
          <div className="flex flex-wrap items-center gap-2">
            {badgeVariantNames.map((variant) => (
              <Badge key={variant} variant={variant} soft={soft} size="md">
                {variant}
              </Badge>
            ))}
          </div>
        </div>
      ))}
    </div>
  ),
};
