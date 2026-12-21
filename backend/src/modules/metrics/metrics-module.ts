// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { metricHandlers } from '#/modules/metrics/metrics-handlers';

defineBackendModule({
  name: 'metrics',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for retrieving aggregate entity counts such as users and organizations. Monitoring requests
    trigger a single OpenTelemetry log record export containing the current counts.`,
  routes: [{ path: '/public/metrics', app: metricHandlers }],
});
