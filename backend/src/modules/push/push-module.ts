// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { pushHandlers } from '#/modules/push/push-handlers';

defineBackendModule({
  name: 'push',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Web Push delivery endpoints for managing per-device subscriptions and exposing VAPID public keys.
    Delivers push notifications to subscribed devices when no real-time stream is open, and remains inactive unless
    push is enabled with valid VAPID credentials.`,
  routes: [{ path: '/push', app: pushHandlers }],
});
