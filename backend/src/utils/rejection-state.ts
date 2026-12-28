// review:unreviewed

import type { BatchRejections } from '#/schemas';

export type RejectionState = Required<BatchRejections>;

/** @public */
export const createRejectionState = (): RejectionState => ({ rejectedIds: [], rejectionReasons: {} });
