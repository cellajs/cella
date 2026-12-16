// review:reviewed by:flipvanhaaren (2026-12-16, ab5dbe17)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { LoaderCircleIcon, MailIcon } from 'lucide-react';
import { Button } from '~/modules/ui/button';

/** Displays a button or a component that looks like a button. */
const meta = {
  title: 'ui/Button',
  component: Button,
  tags: ['autodocs'],
  argTypes: { children: { control: 'text' } },
  parameters: { layout: 'centered' },
  args: { variant: 'default', size: 'default', children: 'Button' },
} satisfies Meta<typeof Button>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Use the default button for primary actions and commands. */
export const Default: Story = {};

/** Use the `outline` button to reduce emphasis on secondary actions. */
export const Outline: Story = { args: { variant: 'outline' } };

/** Use the `ghost` button for subtle, less intrusive actions. */
export const Ghost: Story = { args: { variant: 'ghost' } };

/** Use the `secondary` button for less emphasized actions that complement the primary button. */
export const Secondary: Story = { args: { variant: 'secondary' } };

/** Use the `destructive` button for errors, alerts or anything that needs immediate attention. */
export const Destructive: Story = { args: { variant: 'destructive' } };

/** Use the `link` button for text-only tertiary actions, such as navigation. */
export const Link: Story = { args: { variant: 'link' } };

/** A disabled button with a spinner marks an action in progress. */
export const Loading: Story = {
  render: (args) => (
    <Button {...args}>
      <LoaderCircleIcon className="size-4 animate-spin" />
      Button
    </Button>
  ),
  args: { ...Outline.args, disabled: true },
};

export const WithIcon: Story = {
  render: (args) => (
    <Button {...args}>
      <MailIcon className="size-4" /> Login with Email Button
    </Button>
  ),
  args: { ...Secondary.args },
};

/** Use the `sm` size for compact interfaces. */
export const Small: Story = { args: { size: 'sm' } };

/** Use the `lg` size for better visibility and easier interaction. */
export const Large: Story = { args: { size: 'lg' } };

/** Use the `icon` size for a button with only an icon. */
export const Icon: Story = {
  args: {
    ...Secondary.args,
    size: 'icon',
    title: 'MailIcon',
    children: <MailIcon />,
  },
};

export const Disabled: Story = { args: { disabled: true } };

const buttonVariantNames = ['default', 'brand', 'destructive', 'success', 'info', 'warning', 'secondary'] as const;

/** Intent button variants in soft and solid fill, side by side, to catch soft labels losing the cascade. */
export const VariantMatrix: Story = {
  parameters: { controls: { disable: true }, layout: 'padded' },
  render: () => (
    <div className="flex flex-col gap-4">
      {([true, false] as const).map((soft) => (
        <div key={String(soft)} className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs font-medium uppercase">{soft ? 'soft' : 'solid'}</p>
          <div className="flex flex-wrap items-center gap-2">
            {buttonVariantNames.map((variant) => (
              <Button key={variant} variant={variant} soft={soft} size="sm">
                {variant}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  ),
};
