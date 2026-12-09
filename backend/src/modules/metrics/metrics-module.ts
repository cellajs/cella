import { defineBackendModule } from '#/lib/module';
import { metricHandlers } from '#/modules/metrics/metrics-handlers';

defineBackendModule({
  name: 'metrics',
  maintainer: 'cella',
  packages: ['backend'],
  description: 'Endpoints for retrieving high-level counts for entities such as users and organizations.',
  routes: [{ path: '/public/metrics', app: metricHandlers }],
});
