// review status:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { Logo } from '~/modules/common/logo';
import { LogoMark, LogoText } from '~/modules/common/logo-art.gen';

const meta = { title: 'common/Logo', component: Logo, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<typeof Logo>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Small: Story = { args: { size: 'sm' } };

export const Large: Story = { args: { size: 'lg' } };

export const ExtraLarge: Story = { args: { size: 'xl' } };

export const CustomColors: Story = { args: { className: '[--logo-ink:#1a1a1a] [&>svg:first-child]:[--logo-ink:#FF6B00]' } };

/** The mark's long side touches its square box, and the text touches its box left and right. */
export const ArtBoxes: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <LogoMark className="outline-primary size-24 outline" />
      <LogoText className="outline-primary h-24 w-auto outline" />
    </div>
  ),
};
