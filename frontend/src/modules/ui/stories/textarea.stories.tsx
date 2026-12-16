// review:reviewed by:flipvanhaaren (2026-12-16, 54efe6e1)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '~/modules/ui/button';
import { Label } from '~/modules/ui/label';
import { Textarea } from '~/modules/ui/textarea';

/** Displays a form textarea or a component that looks like a textarea. */
const meta = {
  title: 'ui/Textarea',
  component: Textarea,
  tags: ['autodocs'],
  argTypes: {},
  args: { placeholder: 'Type your message here.', disabled: false },
} satisfies Meta<typeof Textarea>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Disabled: Story = { args: { disabled: true } };

/** Use `Label` for a descriptive label above or beside the textarea. */
export const WithLabel: Story = {
  render: (args) => (
    <div className="grid w-full gap-1.5">
      <Label htmlFor="message">Your message</Label>
      <Textarea {...args} id="message" />
    </div>
  ),
};

/** A text element below the textarea gives users extra instructions. */
export const WithText: Story = {
  render: (args) => (
    <div className="grid w-full gap-1.5">
      <Label htmlFor="message-2">Your Message</Label>
      <Textarea {...args} id="message-2" />
      <p className="text-muted-foreground text-sm">Your message will be copied to the support team.</p>
    </div>
  ),
};

/** A `Button` shows that the textarea can be submitted. */
export const WithButton: Story = {
  render: (args) => (
    <div className="grid w-full gap-2">
      <Textarea {...args} />
      <Button type="submit">Send Message</Button>
    </div>
  ),
};
