import { defineBackendModule } from '#/lib/module';
import { metricHandlers } from '#/modules/metrics/metrics-handlers';
import { appCountsDestination, postAppCounts } from '#/modules/metrics/operations/post-app-counts';

defineBackendModule({
  name: 'metrics',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for retrieving high-level counts for entities such as users and organizations. With a
    destination set, the jobs service posts the app's counts to a monitor every 15 minutes.`,
  routes: [{ path: '/public/metrics', app: metricHandlers }],
  // A count and one post of 10 s at most: a run that outlives 5 minutes hangs.
  jobs: appCountsDestination
    ? [{ name: 'app-counts-post', cron: '*/15 * * * *', run: postAppCounts.bind(null, appCountsDestination), expireInSeconds: 300 }]
    : [],
});
