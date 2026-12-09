import { appConfig } from 'shared';
import { appNotificationKinds } from '#/schemas/schemas.app';

/**
 * `mention` survives a muted channel; an app's `resolveRecipients` classifies thread activity as `comment` or `reply`.
 * `bundle.ready` and `bundle.failed` tell an export's creator how its packing ended.
 */
const templateNotificationKinds = ['mention', 'comment', 'reply', 'bundle.ready', 'bundle.failed'] as const;

/** The template kinds and the app's; an app kind is never emailed at once, and a muted membership silences it. */
export const notificationKinds = [...templateNotificationKinds, ...appNotificationKinds] as const;

export type NotificationKind = (typeof notificationKinds)[number];

/** Kinds the fan-out emails at once. */
export const instantEmailKinds = (): NotificationKind[] => (appConfig.has.commentEmails ? ['mention', 'comment', 'reply'] : ['mention']);
