// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ComponentProps } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { AvatarFormField } from '~/modules/common/form-fields/avatar-form-field';

interface AvatarStoryValues {
  thumbnailUrl: string | null;
}

interface AvatarStoryProps {
  entity: ComponentProps<typeof AvatarFormField>['entity'];
  defaultUrl?: string | null;
}

function AvatarFormFieldStory({ entity, defaultUrl = null }: AvatarStoryProps) {
  const form = useForm<AvatarStoryValues>({ defaultValues: { thumbnailUrl: defaultUrl } });

  return (
    <FormProvider {...form}>
      <div className="w-96">
        <AvatarFormField control={form.control} name="thumbnailUrl" entity={entity} />
      </div>
    </FormProvider>
  );
}

const meta = { title: 'common/AvatarFormField', component: AvatarFormField, tags: ['autodocs'], parameters: { layout: 'centered' } } satisfies Meta<
  typeof AvatarFormField
>;

export default meta;
type Story = StoryObj<typeof meta>;

export const UserEmpty: Story = {
  args: {
    control: undefined as never,
    name: 'thumbnailUrl',
    entity: { entityType: 'user', id: 'user-1', name: 'Ada Lovelace' },
  },
  render: function Render() {
    return <AvatarFormFieldStory entity={{ entityType: 'user', id: 'user-1', name: 'Ada Lovelace' }} />;
  },
};

export const UserWithImage: Story = {
  args: {
    control: undefined as never,
    name: 'thumbnailUrl',
    entity: { entityType: 'user', id: 'user-2', name: 'Grace Hopper' },
  },
  render: function Render() {
    return (
      <AvatarFormFieldStory
        entity={{ entityType: 'user', id: 'user-2', name: 'Grace Hopper' }}
        defaultUrl="https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=200&q=80"
      />
    );
  },
};

export const OrganizationEmpty: Story = {
  args: {
    control: undefined as never,
    name: 'thumbnailUrl',
    entity: { entityType: 'organization', id: 'org-1', name: 'Raak Labs' },
  },
  render: function Render() {
    return <AvatarFormFieldStory entity={{ entityType: 'organization', id: 'org-1', name: 'Raak Labs' }} />;
  },
};

export const OrganizationWithImage: Story = {
  args: {
    control: undefined as never,
    name: 'thumbnailUrl',
    entity: { entityType: 'organization', id: 'org-2', name: 'Northwind' },
  },
  render: function Render() {
    return (
      <AvatarFormFieldStory
        entity={{ entityType: 'organization', id: 'org-2', name: 'Northwind' }}
        defaultUrl="https://images.unsplash.com/photo-1560179707-f14e90ef3623?auto=format&fit=crop&w=200&q=80"
      />
    );
  },
};
