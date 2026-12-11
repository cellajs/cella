// review status:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect } from 'storybook/test';
import { EntityChip } from '~/modules/common/entity-chip';

const meta = { title: 'common/EntityChip', component: EntityChip, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof EntityChip
>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Organization: Story = {
  args: { entity: { entityType: 'organization', id: '2', name: 'Acme Corp' } },
  play: async ({ canvasElement }) => {
    const chip = canvasElement.querySelector('[data-slot="chip"]')?.getBoundingClientRect();
    const avatar = canvasElement.querySelector('[data-slot="avatar"]')?.getBoundingClientRect();

    await expect(chip).toBeDefined();
    // The avatar covers the chip's start edge and border
    await expect(avatar?.left).toBe(chip?.left);
    await expect(avatar?.top).toBe(chip?.top);
    await expect(avatar?.height).toBe(chip?.height);
  },
};

export const User: Story = { args: { entity: { entityType: 'user', id: '1', name: 'Alice Smith' } } };

export const WithImage: Story = {
  args: { entity: { entityType: 'user', id: '1', name: 'Alice', thumbnailUrl: 'https://i.pravatar.cc/150?u=alice' } },
};
