// review:unreviewed

import type { StxBase } from 'sdk';
import { serverNow } from '~/lib/server-clock';

let lastEditTime = 0;

/**
 * One time for every field the mutation edits, later than the last one this browser tab gave.
 * Build it when the edit is made: the time tells the server when, however long the write waits or is sent again.
 */
export function createStxForUpdate(scalarFieldNames: string[]): StxBase {
  lastEditTime = Math.max(serverNow(), lastEditTime + 1);
  return { fieldTimestamps: Object.fromEntries(scalarFieldNames.map((name) => [name, lastEditTime])) };
}
