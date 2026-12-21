// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, userGuard } from '#/middlewares/guard';
import { oneClickUnsubscribeLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { unsubscribeCategories } from '#/modules/notification/helpers/category-token';
import {
  markReadBodySchema,
  markReadResponseSchema,
  notificationListQuerySchema,
  notificationListResponseSchema,
  preferencesSchema,
  updatePreferencesBodySchema,
} from '#/modules/notification/notification-schema';
import { locationSchema, maxLength, validIdSchema } from '#/schemas';

/** The link token of one email category: the user, the category and an HMAC over both. */
const unsubscribeQuerySchema = z.object({ user: validIdSchema, category: z.enum(unsubscribeCategories), token: z.string().max(maxLength.field) });

export const notificationRoutes = createXRoutes(['notifications', 'cella'], {
  listNotifications: xRoute({
    method: 'get',
    path: '/notifications',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'List notifications',
    description:
      "Returns the current user's notification inbox, newest first, along with the unread count. Excludes ambient posts (tracked via unseen counts); entries older than the retention window are pruned nightly.",
    request: { query: notificationListQuerySchema },
    responses: { 200: json('Notifications and unread count', notificationListResponseSchema) },
  }),
  markNotificationsRead: xRoute({
    method: 'post',
    path: '/notifications/~mark-read',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Mark notifications as read',
    description:
      'Marks specific notifications by ID, an entire thread, or all unread notifications (when the body is empty) as read. An empty `ids` array marks none, combining `ids` with `threadId` is rejected, and repeated calls are idempotent.',
    request: { body: jsonBody(markReadBodySchema) },
    responses: { 200: json('Marked read\n\n`updated` is the number of notifications marked read by this request.', markReadResponseSchema) },
  }),
  getNotificationPreferences: xRoute({
    method: 'get',
    path: '/me/notification-preferences',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get notification preferences',
    description: 'Returns email and digest notification preferences for the current user. In-app delivery cannot be disabled.',
    responses: { 200: json('Notification preferences', preferencesSchema) },
  }),
  updateNotificationPreferences: xRoute({
    method: 'patch',
    path: '/me/notification-preferences',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Update notification preferences',
    description: 'Partially updates notification preferences for the current user; omitted keys keep their stored values.',
    request: { body: jsonBody(updatePreferencesBodySchema) },
    responses: { 200: json('Preferences updated', preferencesSchema) },
  }),
  openUnsubscribeLink: xRoute({
    method: 'get',
    path: '/notifications/unsubscribe',
    xGuard: [publicGuard],
    summary: 'Open unsubscribe link',
    description:
      'Redirects an email unsubscribe link to a confirmation page without modifying preferences, protecting against automated email scanners and link previews. No authentication required.',
    request: { query: unsubscribeQuerySchema },
    responses: { 302: { description: 'Redirect to confirmation', headers: locationSchema } },
  }),
  unsubscribeNotifications: xRoute({
    method: 'post',
    path: '/notifications/unsubscribe',
    xGuard: [publicGuard],
    xRateLimiter: [oneClickUnsubscribeLimiter],
    summary: 'Unsubscribe from a notification category',
    description:
      'Disables email notifications for the single category encoded in the token without affecting other categories. Used by the confirmation page and RFC 8058 one-click unsubscribe clients. No authentication required.',
    request: { query: unsubscribeQuerySchema },
    responses: { 204: { description: 'Category disabled' }, ...errors(403, 404) },
  }),
  resubscribeNotifications: xRoute({
    method: 'post',
    path: '/notifications/~resubscribe',
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('unsubscribe', { signsIn: false })],
    summary: 'Resubscribe to a notification category',
    description:
      'Re-enables a previously unsubscribed notification category using the same link token from the confirmation page. No authentication required.',
    request: { query: unsubscribeQuerySchema },
    responses: { 204: { description: 'Category enabled' }, ...errors(403, 404) },
  }),
});
