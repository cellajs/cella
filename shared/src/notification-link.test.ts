// review:reviewed by:flipvanhaaren (2026-12-27, 32f339ce)

import { describe, expect, it } from 'vitest';
import { buildNotificationLink, type NotificationLinkSearch, notificationLinkSearchSchema } from './notification-link.ts';

const frontendUrl = 'https://app.example.test';

const search: NotificationLinkSearch = {
  organizationId: 'org-1',
  channelId: 'org-1',
  channelType: 'organization',
  productType: 'attachment',
  subjectId: 'comment-1',
  threadId: 'post-1',
  nid: 'notification-1',
};

/** What the `/n` route reads back from the link. */
const parse = (link: string) => notificationLinkSearchSchema.parse(Object.fromEntries(new URL(link).searchParams.entries()));

describe('buildNotificationLink', () => {
  it('carries every search field through the link, the thread id included', () => {
    const link = buildNotificationLink(frontendUrl, search);
    expect(link.startsWith(`${frontendUrl}/n?`)).toBe(true);
    expect(parse(link)).toEqual(search);
  });

  it('leaves out the optional fields a notification lacks', () => {
    const { productType: _productType, subjectId: _subjectId, threadId: _threadId, nid: _nid, ...location } = search;
    const link = buildNotificationLink(frontendUrl, location);
    expect(new URL(link).searchParams.has('threadId')).toBe(false);
    expect(parse(link)).toEqual(location);
  });
});
