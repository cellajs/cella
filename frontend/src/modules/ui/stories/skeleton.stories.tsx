// review:reviewed by:flipvanhaaren (2026-12-16, 7a29f436)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Skeleton } from '~/modules/ui/skeleton';

/** Use to show a placeholder while content is loading. */
const meta = { title: 'ui/Skeleton', component: Skeleton, tags: ['autodocs'], argTypes: {}, parameters: { layout: 'centered' } } satisfies Meta<
  typeof Skeleton
>;

export default meta;

type Story = StoryObj<typeof Skeleton>;

export const Default: Story = {
  render: (args) => (
    <div className="flex items-center gap-4">
      <Skeleton {...args} className="size-12 rounded-full" />
      <div className="flex flex-col gap-2">
        <Skeleton {...args} className="h-4 w-[250px]" />
        <Skeleton {...args} className="h-4 w-[200px]" />
      </div>
    </div>
  ),
};
