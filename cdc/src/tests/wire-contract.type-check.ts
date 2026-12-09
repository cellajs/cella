import type { CdcMessage, CdcWorkerHealth } from '#/lib/cdc-websocket';
import type { HealthPush } from '../network/health-reporter';
import type { CdcOutboundMessage } from '../services/api-messages';

/** True when every message of `Sent` is one of the messages of `Accepted`. Distributes over the worker's union. */
type EachConforms<Sent, Accepted> = Sent extends Accepted ? true : false;

type Assert<T extends true> = T;

/** Fails `pnpm ts` when a message CDC sends, activity included, is not a `CdcMessage` the API reads after the parse. */
export type CdcConformsToBackendSchema = Assert<EachConforms<CdcOutboundMessage, CdcMessage>>;

/** Fails `pnpm ts` when the health push CDC grades is not a `CdcWorkerHealth`, the shape the API passes on. */
export type HealthPushConformsToBackend = Assert<HealthPush extends CdcWorkerHealth ? true : false>;
