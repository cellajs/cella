// review status:unreviewed

import type { Pgoutput } from 'pg-logical-replication';

/** When a BEGIN's transaction committed, in Unix ms: the replication client gives Unix-epoch microseconds. */
export const commitTimeMs = (msg: Pgoutput.MessageBegin): number => Number(msg.commitTime.valueOf() / 1000n);
