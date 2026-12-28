// review:unreviewed

import { createOtelSDK, type OtelSDK } from 'shared/telemetry/otel';
import { serviceTelemetry } from './pino';

/** The Yjs relay's OTel SDK: traces, metrics and logs. */
export const otel: OtelSDK = createOtelSDK({
  service: serviceTelemetry,
  pool: { name: 'yjs', load: async () => (await import('../data/db')).db.$client },
});

const meter = otel.meterProvider.getMeter('yjs-health');

meter
  .createObservableGauge('yjs.connections.active', { description: 'Open sockets on the Yjs relay', unit: '{connection}' })
  .addCallback(async (result) => {
    const { getSocketCount } = await import('../server/ws-server');
    result.observe(getSocketCount());
  });

meter
  .createObservableGauge('yjs.documents.active', { description: 'Active collaborative document sessions', unit: '{document}' })
  .addCallback(async (result) => {
    const { getSessionCount } = await import('../collab/sessions');
    result.observe(getSessionCount());
  });

meter
  .createObservableGauge('yjs.clients.active', { description: 'Total sockets across all document sessions', unit: '{client}' })
  .addCallback(async (result) => {
    const { getJoinedSocketCount } = await import('../collab/sessions');
    result.observe(getJoinedSocketCount());
  });
