// review status:unreviewed

import { appConfig } from 'shared';

/**
 * `mention` survives a muted channel; an app's `resolveRecipients` classifies thread activity as `comment` or `reply`.
 * `bundle.ready` and `bundle.failed` tell an export's creator how its packing ended.
 */
export const notificationKinds = ['mention', 'comment', 'reply', 'bundle.ready', 'bundle.failed'] as const;

export type NotificationKind = (typeof notificationKinds)[number];

/** Kinds the fan-out emails at once. */
export const instantEmailKinds = (): NotificationKind[] => (appConfig.has.commentEmails ? ['mention', 'comment', 'reply'] : ['mention']);
