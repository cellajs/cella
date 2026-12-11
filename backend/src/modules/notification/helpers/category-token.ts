// review status:unreviewed

import { createHmac } from 'node:crypto';
import { appConfig } from 'shared';
import { serviceSecret } from '#/env';
import { safeEqual } from '#/utils/safe-equal';

/** The email categories an unsubscribe link turns off, one category per link. */
export const unsubscribeCategories = ['digest', 'mention', 'comment', 'newsletter'] as const;
export type UnsubscribeCategory = (typeof unsubscribeCategories)[number];

/** Keyed on the user id, not the email: the link carries an opaque identifier that survives an email change. */
const generateCategoryToken = (userId: string, category: UnsubscribeCategory) =>
  createHmac('sha256', serviceSecret('UNSUBSCRIBE_SECRET')).update(`${userId}:${category}`, 'utf8').digest('hex');

/** Whether `token` is this user's token for this category; a token for one category never stops another. */
export const isCategoryToken = (userId: string, category: UnsubscribeCategory, token: string) =>
  safeEqual(token, generateCategoryToken(userId, category));

/** The unsubscribe link for one category: its token is stored nowhere and never expires. */
export const buildUnsubscribeLink = (userId: string, category: UnsubscribeCategory) => {
  const token = generateCategoryToken(userId, category);
  return `${appConfig.apiUrl}/notifications/unsubscribe?user=${userId}&category=${category}&token=${token}`;
};
