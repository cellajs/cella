// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { entityHandlers } from '#/modules/entities/entities-handlers';
import { deleteQueuedStorage } from '#/modules/entities/operations/delete-queued-storage';
import { unusedUploadsQueue } from '#/modules/entities/operations/delete-unused-uploads';
import { runRetention } from '#/modules/entities/operations/run-retention';
import { startStreamSessionRecheck } from '#/modules/entities/operations/stream-session-recheck';

defineBackendModule({
  name: 'entities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Cross-entity endpoints for checking slug availability and delivering real-time entity sync streams and
    catch-up updates. The stream notifies signed-in clients of changes to readable entities and sends signals for other
    updates.`,
  jobs: [
    // Runs hourly at :45 to stay clear of the digest job.
    { name: 'deleted-storage-cleanup', cron: '45 * * * *', run: () => deleteQueuedStorage() },
    // Extended expiry for initial retention runs with large backlogs.
    { name: 'retention', cron: '15 3 * * *', run: () => runRetention(), expireInSeconds: 4 * 60 * 60 },
  ],
  queues: [unusedUploadsQueue],
  daemons: [{ service: 'api', start: startStreamSessionRecheck }],
  routes: [{ path: '/', app: entityHandlers }],
  // Sent to channel readers on update (including archive) or non-organization channel delete.
  signals: [
    { type: 'channel.deleted', audiences: ['readers'] },
    { type: 'channel.updated', audiences: ['readers'] },
  ],
});
