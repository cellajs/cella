// review:unreviewed

import { Field } from '@base-ui/react/field';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { type EntityRole, hierarchy } from 'shared';
import { SelectRoles } from '~/modules/system/select-roles';

/** The organization's default role, `member` in the template: an app that renames it runs this file unchanged. */
const memberRole = hierarchy.getLeastPrivilegedRole('organization');

const meta = {
  title: 'common/SelectRoles',
  component: SelectRoles,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  // Its checkboxes are `Field.Item`s, which need the field root a `FormItem` renders
  decorators: [
    (Story) => (
      <Field.Root>
        <Story />
      </Field.Root>
    ),
  ],
} satisfies Meta<typeof SelectRoles>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  args: {
    value: [],
    onChange: () => {},
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole[]>([]);

    return <SelectRoles value={value} onChange={setValue} />;
  },
};

export const Preselected: Story = {
  args: {
    value: [memberRole],
    onChange: () => {},
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole[]>([memberRole]);

    return <SelectRoles value={value} onChange={setValue} />;
  },
};

export const MultipleSelected: Story = {
  args: {
    value: [memberRole, 'admin'],
    onChange: () => {},
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole[]>([memberRole, 'admin']);

    return <SelectRoles value={value} onChange={setValue} />;
  },
};

export const WrappedLayout: Story = {
  args: {
    value: [memberRole],
    onChange: () => {},
  },
  render: function Render() {
    const [value, setValue] = useState<EntityRole[]>([memberRole]);

    return (
      <div className="w-64 rounded-lg border p-4">
        <SelectRoles value={value} onChange={setValue} className="sm:grid-cols-1" />
      </div>
    );
  },
};
