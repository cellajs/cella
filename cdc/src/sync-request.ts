// review:unreviewed

import process from 'node:process';
import { awaitSyncCounterResult, requestSyncCounters } from '#/modules/entities/sync-requests';
import { resourceLimits } from './constants';
import { cdcDb } from './lib/db';

const { countTimeoutMs, verifyTimeoutMs } = resourceLimits.syncCounters;

/** CLI for `pnpm sync verify` and `pnpm sync rebuild`: requests a sync counter verify or rebuild and awaits the result. */
async function main(): Promise<void> {
  const request = process.argv[2];
  if (request !== 'verify' && request !== 'rebuild') throw new Error('Usage: sync-request <verify|rebuild>');
  const waitSeconds = Number(process.argv[3] ?? (request === 'verify' ? verifyTimeoutMs : countTimeoutMs) / 1000);
  if (!Number.isFinite(waitSeconds) || waitSeconds <= 0) throw new Error('Usage: sync-request <verify|rebuild> [wait seconds, a positive number]');

  const since = await requestSyncCounters(cdcDb, request);
  console.info(`Asked CDC for a ${request}: waiting ${waitSeconds} s at most for its response.`);
  const { responded, differences, generation } = await awaitSyncCounterResult(cdcDb, request, since, waitSeconds);

  if (!responded) {
    console.error(`No response from CDC in ${waitSeconds} s. It responds while it reads the stream: is it running, and is the API reachable?`);
    if (request === 'verify') console.error('A verify that did not finish gives no response either: the CDC log then holds the reason.');
    else console.error('The rebuild request stays: CDC rebuilds once it reads the stream.');
    process.exitCode = 1;
  } else if (request === 'rebuild') {
    console.info(`Sync counters rebuilt from the tables. Generation ${generation}: clients refetch.`);
  } else if (differences.length === 0) {
    console.info('Sync counters verified: the counters agree with the tables.');
  } else {
    console.error(`Sync counters were wrong: ${differences.length} counter(s) differed from the tables.`);
    for (const { channelId, key, stored, counted } of differences.slice(0, 50))
      console.error(`  ${channelId} ${key}: held ${stored}, counted ${counted}`);
    console.error(`CDC rebuilt the sync counters of their organizations from the tables. Generation ${generation}: the clients of those refetch.`);
    process.exitCode = 1;
  }
}

await main().finally(() => cdcDb.$client.end());
