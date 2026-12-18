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
    summary: 'Get the Web Push application server key',
    description:
      'Returns the VAPID public key `PushManager.subscribe()` needs, or null while push sending is off ' +
      '(push turned off, VAPID keys missing, or keys or subject refused); the client then offers no push toggle. ' +
      "`subscribed` tells whether the current user's notifications are pushed to this browser.",
    responses: { 200: json('VAPID public key', pushVapidResponseSchema) },
  }),
  createPushSubscription: xRoute({
    method: 'post',
    path: '/subscriptions',
    xGuard: [userGuard],
    xRateLimiter: [pushSubscriptionLimiter],
    summary: 'Register a Web Push subscription',
    description:
      "Stores the push subscription of this browser for the current user, in place of the browser's earlier one. " +
      'The endpoint must be an https URL of a known browser push service. An embedded session, which belongs to no known browser, is refused. ' +
      'The subscription goes when the user signs out of this browser, from here or from another one; it outlasts a session that expires.',
    request: { body: jsonBody(pushSubscriptionSchema) },
    responses: { 204: { description: 'Subscription stored' } },
  }),
  removePushSubscription: xRoute({
    method: 'post',
    path: '/subscriptions/~remove',
    xGuard: [userGuard],
    summary: 'Remove the Web Push subscription',
    description: "Stops pushing the current user's notifications to this browser; without a subscription it changes nothing.",
    responses: { 204: { description: 'Subscription removed' } },
  }),
});
