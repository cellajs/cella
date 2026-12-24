// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import i18n from 'i18next';
import { type RefObject, useRef } from 'react';
import type { Tenant } from 'sdk';
import { appConfig } from 'shared';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { unsavedStore } from '~/modules/common/form/unsaved-store';
import { Sheeter } from '~/modules/common/sheeter/sheeter';
import { openUpdateTenantSheet } from '~/modules/tenants/table/tenants-columns';
import { updateTenantFormId } from '~/modules/tenants/update-tenant-form';
import { openUpdateUserSheet } from '~/modules/user/table/users-columns';
import type { BaseUser } from '~/modules/user/types';
import { updateUserFormId } from '~/modules/user/update-user-form';
import { userStore } from '~/modules/user/user-store';
import { withApp } from '~/stories/with-app';

type Opener = (triggerRef: RefObject<HTMLButtonElement | null>) => void;

// Fixtures carry the fields the edit forms read; the rest of the generated types stays unset.
const user = { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com', slug: 'ada' } as BaseUser;
const tenant = {
  id: 'tenant-1',
  status: 'active',
  organization: { id: 'tenant-1', name: 'Acme', slug: 'acme', thumbnailUrl: null, entityType: 'organization' },
} as Tenant;

const translations = {
  edit_resource: 'Edit {{resource, lowercase}}',
  user: 'User',
  tenant: 'Tenant',
  connection_other: 'Connections',
  general: 'General',
  unsaved_changes: 'Unsaved changes',
};

function EditSheetTrigger({ open }: { open: Opener }) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => open(triggerRef)}>
        Edit
      </button>
      <Sheeter />
    </>
  );
}

/** Edit sheets the entity tables open from a row: one form card, titled with the resource and an unsaved badge. */
const meta = {
  title: 'common/sheeter/openEditSheet',
  component: EditSheetTrigger,
  decorators: [withApp],
  beforeEach: () => {
    i18n.addResourceBundle('en', 'c', translations, true, true);
    // The user form compares the edited user with the signed-in one.
    userStore.setState({ user: { ...user, id: 'me' } as never });
    // Stored unsaved values show the unsaved badge.
    const unsavedFormIds = [updateUserFormId(user.id), updateTenantFormId(tenant.id)];
    for (const formId of unsavedFormIds) unsavedStore.getState().setForm(formId, { name: 'Unsaved' });
    return () => {
      i18n.removeResourceBundle('en', 'c');
      userStore.setState({ user: null });
      for (const formId of unsavedFormIds) unsavedStore.getState().resetForm(formId);
    };
  },
} satisfies Meta<typeof EditSheetTrigger>;

export default meta;
type Story = StoryObj<typeof meta>;

async function openAndClose(canvasElement: HTMLElement, { id, title, container }: Record<string, string>) {
  const trigger = within(canvasElement).getByRole('button', { name: 'Edit' });
  await userEvent.click(trigger);

  const body = within(document.body);
  const sheet = await body.findByRole('dialog');
  await expect(sheet.id).toBe(id);
  await expect(within(sheet).getByRole('heading', { name: new RegExp(title) })).toBeVisible();
  await expect(within(sheet).getAllByText('Unsaved changes').length).toBeGreaterThan(0);

  const form = sheet.querySelector('form');
  await expect(form).not.toBeNull();
  await expect(form?.closest('.container')?.className).toBe(container);

  // Escape is the keyboard way out.
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(trigger).toHaveFocus());
  return sheet;
}

export const User: Story = {
  args: { open: (triggerRef) => openUpdateUserSheet(user, triggerRef) },
  play: async ({ canvasElement }) => {
    const sheet = await openAndClose(canvasElement, { id: `update-user-${user.id}`, title: 'Edit user', container: 'container w-full' });
    await expect(sheet.querySelectorAll('[data-slot="card"]')).toHaveLength(1);
  },
};

/** A dismissed sheet stays mounted while it slides out; its entry is removed once the exit animation ends. */
export const DismissAnimatesOut: Story = {
  name: 'Dismiss animates out',
  args: { open: (triggerRef) => openUpdateUserSheet(user, triggerRef) },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Edit' }));
    const sheet = await within(document.body).findByRole('dialog');

    // An Escape during the slide-in reverses a transition barely begun: the sheet leaves within a frame.
    await Promise.all(sheet.getAnimations().map((animation) => animation.finished));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(sheet.isConnected).toBe(true);
      expect(sheet).toHaveAttribute('data-closed');
    });
    await waitFor(() => expect(sheet.isConnected).toBe(false));
  },
};

export const TenantSheet: Story = {
  name: 'Tenant',
  args: { open: (triggerRef) => openUpdateTenantSheet(tenant, triggerRef) },
  // The connections section shows only while the sso method is on, which an app may keep off.
  beforeEach: () => {
    const { enabledAuthMethods } = appConfig;
    // Reflect: an app's config types its methods as the literal list it enables, which may leave sso out.
    Reflect.set(appConfig, 'enabledAuthMethods', [...enabledAuthMethods, 'sso']);
    return () => {
      Reflect.set(appConfig, 'enabledAuthMethods', enabledAuthMethods);
    };
  },
  play: async ({ canvasElement }) => {
    const sheet = await openAndClose(canvasElement, { id: `update-tenant-${tenant.id}`, title: 'Edit tenant', container: 'container w-full' });
    const cards = [...sheet.querySelectorAll('[data-slot="card"]')];
    await expect(cards).toHaveLength(2);
    await expect(cards[0]).toHaveClass('mb-4');
    await expect(cards[0]).toHaveTextContent('General');
    await expect(cards[0].querySelector('form')).not.toBeNull();
    await expect(cards[0]).toHaveTextContent('Unsaved changes');
    await expect(sheet.querySelector('[data-slot="sheet-title"]')).not.toHaveTextContent('Unsaved changes');
    await expect(cards[1]).toHaveClass('mb-20');
    await expect(cards[1]).toHaveTextContent('Connections');
  },
};
