// review status:unreviewed

import { type Grant, readsWholeChannel } from 'shared';
import type { StreamCatchupResponse } from '#/schemas/stream-schemas';

/** `ok` may show the organization's frontier, `opaque` reads rows but no frontier, `forbidden` has no read route. */
export type ViewReadStatus = StreamCatchupResponse['views'][number]['status'];

/** Answers `ok` only when the grants read the whole organization, with no row condition and no `notIn`. */
export const viewReadStatus = (grants: readonly Grant[], organizationId: string): ViewReadStatus => {
  if (readsWholeChannel(grants, { organization: organizationId })) return 'ok';
  return grants.length === 0 ? 'forbidden' : 'opaque';
};
