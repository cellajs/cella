// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { entityHandlers } from '#/modules/entities/entities-handlers';
import { clearDeletedStorage } from '#/modules/entities/operations/clear-deleted-storage';
import { unusedUploadsQueue } from '#/modules/entities/operations/delete-unused-uploads';
import { runRetention } from '#/modules/entities/operations/run-retention';

defineBackendModule({
  name: 'entities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints that operate across multiple entity types, such as users and organizations.
    Entities are identifiable domain objects that may be contextual, hierarchical (with parent/child
    relations), or actor-like. These routes check whether a slug is free and serve the stream and its catchup,
    which tell a signed-in client about changes to the entities it may read and send it signals about the rest.`,
  jobs: [
    // Runs hourly at :45 to stay clear of the digest job.
    { name: 'deleted-storage-cleanup', cron: '45 * * * *', run: () => clearDeletedStorage() },
    // Extended expiry for initial retention runs with large backlogs.
    { name: 'retention', cron: '15 3 * * *', run: () => runRetention(), expireInSeconds: 4 * 60 * 60 },
  ],
  queues: [unusedUploadsQueue],
  routes: [{ path: '/', app: entityHandlers }],
  // Sent to channel readers on update (including archive) or non-organization channel delete.
  signals: [
    { type: 'channel.deleted', audiences: ['readers'] },
    { type: 'channel.updated', audiences: ['readers'] },
  ],
});
