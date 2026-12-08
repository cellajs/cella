import { type Grant, readsWholeChannel } from 'shared';
import type { StreamCatchupResponse } from '#/schemas/stream-schemas';

/** Catchup disclosure of an organization's frontier: `ok` proves full read coverage, `opaque` allows rows but no number, `forbidden` no route. */
export type ViewReadStatus = StreamCatchupResponse['views'][number]['status'];

/**
 * Whether an organization's frontier of a product type may be shown, from the read grants a list of it reads
 * (`readGrants`). Only a read of the whole organization proves the frontier: a grant below it, with a row condition or
 * with a `notIn` reads part of it.
 */
export const viewReadStatus = (grants: readonly Grant[], organizationId: string): ViewReadStatus => {
  if (readsWholeChannel(grants, { organization: organizationId })) return 'ok';
  return grants.length === 0 ? 'forbidden' : 'opaque';
};
