import type { RetentionStep } from '#/tables';

/**
 * SQL statements the retention procedure runs first, before it drops a partition, removes a tombstone or sweeps a row
 * (pinned; apps list theirs): work in the database that must read rows before they age out, such as a roll-up of
 * daily counts. They run in every call of `apply_retention()`, the nightly job's and the one each migration makes.
 * A step that fails ends the call: nothing ages out that night, and a migration fails with it.
 */
export const appRetentionSteps: RetentionStep[] = [];
