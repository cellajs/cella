// review:reviewed by:flipvanhaaren (2026-12-16, 4fff9f5b)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { ScrollArea } from '~/modules/ui/scroll-area';

/** Augments native scroll functionality for custom, cross-browser styling. */
const meta = {
  title: 'ui/ScrollArea',
  component: ScrollArea,
  tags: ['autodocs'],
  argTypes: { children: { control: 'text' } },
  args: {
    className: 'h-32 w-80 rounded-md border p-4',
    children:
      "Jokester began sneaking into the castle in the middle of the night and leaving jokes all over the place: under the king's pillow, in his soup, even in the royal toilet. The king was furious, but he couldn't seem to stop Jokester. And then, one day, the people of the kingdom discovered that the jokes left by Jokester were so funny that they couldn't help but laugh. And once they started laughing, they couldn't stop. The king was so angry that he banished Jokester from the kingdom, but the people still laughed, and they laughed, and they laughed. And they all lived happily ever after.",
  },
  parameters: { layout: 'centered' },
} satisfies Meta<typeof ScrollArea>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Meant for `type="always"`, a prop `ScrollArea` lacks: the story renders like `Default`. */
export const Always: Story = { args: {} };

/** Meant for `type="hover"`, a prop `ScrollArea` lacks: the story renders like `Default`. */
export const Hover: Story = { args: {} };

/** Meant for `type="scroll"`, a prop `ScrollArea` lacks: the story renders like `Default`. */
export const Scroll: Story = { args: {} };
