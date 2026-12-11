// review status:unreviewed

/** Ids only, never content: nothing sensitive passes through the push service. */
export interface NotificationPushPayload {
  t: 'notif';
  activityId: string;
  channelId: string;
  /** The notification's kind, which picks the toast's title. */
  kind: string;
  /** Self-describing `/n` link to the subject, with ids only. */
  url?: string;
}
