// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';

const meta = { title: 'common/UnsavedBadge', component: UnsavedBadge, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof UnsavedBadge
>;

export default meta;
type Story = StoryObj<typeof meta>;

const storyFormId = 'story-form';

/** Stores unsaved values for the story's form: the badge shows while they are stored. */
const withUnsaved = {
  beforeEach: () => {
    unsavedStore.getState().setForm(storyFormId, { name: 'Unsaved' });
    return () => unsavedStore.getState().resetForm(storyFormId);
  },
};

export const Default: Story = { args: { title: 'Settings', formId: storyFormId }, ...withUnsaved };

export const WithReactNodeTitle: Story = { args: { title: <strong>Profile</strong>, formId: storyFormId }, ...withUnsaved };

export const Hidden: Story = { name: 'Without unsaved values', args: { title: 'Settings', formId: 'story-form-clean' } };
