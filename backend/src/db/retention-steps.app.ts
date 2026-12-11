// review status:unreviewed

import type { RetentionStep } from '#/tables';

/**
 * SQL statements the nightly retention run executes first, before it removes a tombstone or deletes a row (pinned; apps
 * list theirs): work in the database that must read rows before they age out, such as a roll-up of daily counts.
 * A step that fails ends the run: nothing ages out that night.
 */
export const appRetentionSteps: RetentionStep[] = [];
