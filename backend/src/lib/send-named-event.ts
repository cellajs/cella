// review:unreviewed

import { logs } from '@opentelemetry/api';
import { type NamedEvent, namedEventRecord } from 'shared/telemetry/named-event-record';
import { ambientRequest } from '#/utils/logger';

// Bound at import to the provider `createOtelSDK` sets later; a record takes the active context, a request's or a job's trace.
const monitor = logs.getLogger('named-events');

/**
 * Sends a monitor a named event (`namedEventRecord`) with the ids of the ambient request: its tenant and the tenant's
 * kind, its organization, its user and its own id. A job's event holds none.
 */
export const sendNamedEvent = (type: string, split: NamedEvent['split']): void => {
  const request = ambientRequest()?.var;
  monitor.emit(
    namedEventRecord({
      type,
      split,
      ids: {
        tenantId: request?.tenant?.id ?? null,
        tenantKind: request?.tenant?.kind ?? null,
        organizationId: request?.organizationId ?? null,
        userId: request?.user?.id ?? null,
        requestId: request?.requestId ?? null,
      },
    }),
  );
};
