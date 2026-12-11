// review status:unreviewed

import type { CdcHealthReport, CdcMessage } from '#/lib/cdc-socket';
import type { CdcOutboundMessage } from '../lib/api-messages';
import type { HealthReport } from '../network/health-reporter';

/** True when every message of `Sent` is one of the messages of `Accepted`. Distributes over CDC's union. */
type EachConforms<Sent, Accepted> = Sent extends Accepted ? true : false;

type Assert<T extends true> = T;

/** Fails `pnpm ts` when a message CDC sends, activity included, is not a `CdcMessage` the API reads after the parse. */
export type CdcConformsToBackendSchema = Assert<EachConforms<CdcOutboundMessage, CdcMessage>>;

/** Fails `pnpm ts` when the health report CDC grades is not a `CdcHealthReport`, the shape the API passes on. */
export type HealthPushConformsToBackend = Assert<HealthReport extends CdcHealthReport ? true : false>;
