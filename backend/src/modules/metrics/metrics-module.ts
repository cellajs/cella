// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { metricHandlers } from '#/modules/metrics/metrics-handlers';

defineBackendModule({
  name: 'metrics',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for retrieving high-level counts for entities such as users and organizations. A monitor
    asks for the app's counts, and the API sends them as one log record over its OpenTelemetry export.`,
  routes: [{ path: '/public/metrics', app: metricHandlers }],
});
