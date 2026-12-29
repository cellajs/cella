// review:unreviewed

import { sql } from 'drizzle-orm';
import { getSeedDb } from '#/db/db';
import { recountChannelCounters, recountViewCounts } from '#/modules/entities/counters-queries';
import { requestSyncCounters } from '#/modules/entities/sync-requests';
import { startSpinner, succeedSpinner } from '#/utils/spinner';
import { defaultCdcSlotName } from '../../../cdc/src/constants';
import type { SeedScript } from '../types';

const db = getSeedDb();

/**
 * Makes the counters match the seeded rows; CDC keeps the channel counters once its replication slot exists.
 * Without a slot the seed recounts them: a CDC that starts later never sees the seed's rows.
 */
export const countersSeed = async () => {
  startSpinner('Recalculating counters...');

  const { productRows } = await recountViewCounts({ var: { db } });
  const slot = await db.execute<Record<string, unknown>>(sql`SELECT 1 FROM pg_replication_slots WHERE slot_name = ${defaultCdcSlotName}`);

  if (slot.rows.length > 0) {
    await requestSyncCounters(db, 'rebuild');
    succeedSpinner(`Asked the CDC worker to rebuild its counters; recounted the view counts of ${productRows} product entities`);
    return;
  }

  const { channelRows } = await db.transaction((tx) => recountChannelCounters({ var: { db: tx } }, null));
  succeedSpinner(`Recalculated counters for ${channelRows} channel entities, ${productRows} product entities`);
};

export const seedConfig: SeedScript = { name: 'counters', run: countersSeed, allowProduction: true };
