// review status:unreviewed

import { appConfig } from 'shared';
import { activityBus } from '#/lib/activity-bus';
import { fanOutNotifications } from '#/modules/notification/operations/fan-out';
import { log } from '#/utils/logger';

// Deletes notify nobody: the inbox shows a deleted subject with empty names, and the digest leaves it out.
for (const entityType of appConfig.productEntityTypes) {
  for (const action of ['created', 'updated'] as const) {
    activityBus.on(`${entityType}.${action}`, async (event) => {
      try {
        await fanOutNotifications(event);
      } catch (error) {
        log.error('Notification fan-out failed', { error, activityIds: event.rows.map((row) => row.activityId) });
      }
    });
  }
}
