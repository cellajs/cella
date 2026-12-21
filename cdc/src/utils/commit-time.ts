// review:unreviewed

import type { Pgoutput } from 'pg-logical-replication';

/** Transaction commit time in Unix ms (pgoutput provides Unix-epoch microseconds). */
export const commitTimeMs = (msg: Pgoutput.MessageBegin): number => Number(msg.commitTime.valueOf() / 1000n);
