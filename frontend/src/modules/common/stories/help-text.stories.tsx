// review status:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { HelpText } from '~/modules/common/help-text';

const meta = { title: 'common/HelpText', component: HelpText, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof HelpText
>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Collapsible: Story = {
  args: {
    children: <span className="text-sm font-medium">What is this setting?</span>,
    content: 'This setting controls the visibility of your profile to other users in the organization.',
  },
};
