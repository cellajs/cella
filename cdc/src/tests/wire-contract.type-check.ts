// review:unreviewed

import type { CdcMessage } from '#/lib/cdc-socket';
import type { CdcOutboundMessage } from '../lib/api-messages';

/** True when every message of `Sent` is one of the messages of `Accepted`. Distributes over CDC's union. */
type EachConforms<Sent, Accepted> = Sent extends Accepted ? true : false;

type Assert<T extends true> = T;

/** Fails `pnpm ts` when a message CDC sends, activity included, is not a `CdcMessage` the API reads after the parse. */
export type CdcConformsToBackendSchema = Assert<EachConforms<CdcOutboundMessage, CdcMessage>>;
