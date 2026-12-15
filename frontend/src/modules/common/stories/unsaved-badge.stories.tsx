// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { draftStore } from '~/modules/common/form/draft-store';
import { UnsavedBadge } from '~/modules/common/unsaved-badge';

const meta = { title: 'common/UnsavedBadge', component: UnsavedBadge, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof UnsavedBadge
>;

export default meta;
type Story = StoryObj<typeof meta>;

const draftFormId = 'story-form';

/** Stores a draft for the story's form: the badge shows while one is stored. */
const withDraft = {
  beforeEach: () => {
    draftStore.getState().setForm(draftFormId, { name: 'Unsaved' });
    return () => draftStore.getState().resetForm(draftFormId);
  },
};

export const Default: Story = { args: { title: 'Settings', formId: draftFormId }, ...withDraft };

export const WithReactNodeTitle: Story = { args: { title: <strong>Profile</strong>, formId: draftFormId }, ...withDraft };

export const Hidden: Story = { name: 'Without a draft', args: { title: 'Settings', formId: 'story-form-clean' } };
