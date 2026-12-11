// review status:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { appConfig } from 'shared';
import { expect, within } from 'storybook/test';
import { AccountNotificationsCard } from '~/modules/notification/account-notifications-card';
import { notificationKeys } from '~/modules/notification/query';
import { withApp } from '~/stories/with-app';

const preferences = { mentionEmails: true, commentEmails: false, digest: 'weekly' };

/** Email switches and the digest cadence, read from the stored preferences. */
const meta = {
  title: 'notification/AccountNotificationsCard',
  component: AccountNotificationsCard,
  decorators: [withApp],
  parameters: { layout: 'padded', app: { queryData: [[notificationKeys.preferences, preferences]] } },
} satisfies Meta<typeof AccountNotificationsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const MentionEmailOnly: Story = {
  beforeEach: () => {
    const { commentEmails } = appConfig.has;
    appConfig.has.commentEmails = false;
    return () => {
      appConfig.has.commentEmails = commentEmails;
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByRole('switch', { name: /mention_email/ })).toBeChecked();
    // No send path reads the comment preference: the switch shows only when `appConfig.has.commentEmails` is on.
    await expect(canvas.queryByRole('switch', { name: /comment_email/ })).toBeNull();
    // i18next runs without resources here: the accessible name is the bare key.
    await expect(await canvas.findByRole('radio', { name: /digest_weekly/ })).toBeChecked();
  },
};

export const WithCommentEmail: Story = {
  beforeEach: () => {
    const { commentEmails } = appConfig.has;
    appConfig.has.commentEmails = true;
    return () => {
      appConfig.has.commentEmails = commentEmails;
    };
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByRole('switch', { name: /comment_email/ })).not.toBeChecked();
  },
};
