// review:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { userGuard } from '#/middlewares/guard';
import { pushSubscriptionLimiter } from '#/middlewares/rate-limiter/limiters';
import { pushSubscriptionSchema, pushVapidResponseSchema } from '#/modules/push/push-schema';

export const pushRoutes = createXRoutes(['push', 'cella'], {
  getPushVapid: xRoute({
    method: 'get',
    path: '/vapid',
    xGuard: [userGuard],
    summary: 'Get Web Push VAPID key',
    description:
      "Returns the VAPID public key required by `PushManager.subscribe()`, or `null` when push notifications are disabled or misconfigured. `subscribed` indicates whether the current user's notifications are pushed to this browser.",
    responses: { 200: json('VAPID public key', pushVapidResponseSchema) },
  }),
  createPushSubscription: xRoute({
    method: 'post',
    path: '/subscriptions',
    xGuard: [userGuard],
    xRateLimiter: [pushSubscriptionLimiter],
    summary: 'Register Web Push subscription',
    description:
      "Registers or replaces the current user's Web Push subscription for this browser, requiring an `https` endpoint from a known browser push service. Embedded sessions are rejected. The subscription persists across session expiry and is removed when the user signs out of this browser.",
    request: { body: jsonBody(pushSubscriptionSchema) },
    responses: { 204: { description: 'Subscription stored' } },
  }),
  removePushSubscription: xRoute({
    method: 'post',
    path: '/subscriptions/~remove',
    xGuard: [userGuard],
    summary: 'Remove Web Push subscription',
    description: "Removes the current user's Web Push subscription for this browser; has no effect if no subscription exists.",
    responses: { 204: { description: 'Subscription removed' } },
  }),
});
