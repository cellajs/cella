// review:unreviewed

/** Prefix for existing row counts at or below a channel (`e:c:{type}`). */
export const entityCountPrefix = 'e:c:';
/** Prefix for existing row counts homed directly at a channel (`e:c:h:{type}`). */
export const entityCountHomePrefix = 'e:c:h:';
/** Prefix for an organization's highest sequence number per product type (`e:f:{type}`). */
export const frontierPrefix = 'e:f:';
/** Prefix for the `seq` of an organization's last change that moved a row of a type to another channel (`e:m:{type}`). */
export const lastMovePrefix = 'e:m:';
/** Prefix for monotonic durable signal counters (`s:{signalType}`); preserved across recounts. */
export const signalCounterPrefix = 's:';
/** Prefix for channel member counts (`m:c:{role}`, plus `m:c:total` and `m:c:pending`). */
export const memberCountPrefix = 'm:c:';
/** Total member count key across all roles. */
export const memberTotalKey = `${memberCountPrefix}total`;
/** The open invitations of a channel: every invitation but a declined one. */
export const memberPendingKey = `${memberCountPrefix}pending`;
/** When a row of a type homed at the channel was last created or published, in epoch ms: `e:li:h:{type}`. */
export const lastCreatedPrefix = 'e:li:h:';
/** When a row of a type homed at the channel was last updated, in epoch ms: `e:lu:h:{type}`. */
export const lastUpdatedPrefix = 'e:lu:h:';

const plainCountPrefixes = [entityCountPrefix, memberCountPrefix];
// Last insert and update timestamp prefixes for rows homed at a channel (`e:li:h:{type}`, `e:lu:h:{type}`).
const activityAtPrefixes = ['e:li:', 'e:lu:'];
// Keys holding a `seq` per product type; CDC sends each as an offset in the range its flush reserves.
const seqKeyPrefixes = [frontierPrefix, lastMovePrefix];
const maxMergePrefixes = [...activityAtPrefixes, ...seqKeyPrefixes];
/** Organization sequence reservation counter key. */
export const sequenceKey = 'sequence';
/** The number of an organization's last sync counter rebuild, on its own counter row: absent reads as 0, and a recount keeps it. */
export const generationKey = 'generation';

const startsWithAny = (key: string, prefixes: string[]) => prefixes.some((prefix) => key.startsWith(prefix));
const likeAny = (column: string, prefixes: string[]) => prefixes.map((prefix) => `${column} LIKE '${prefix}%'`).join(' OR ');

/** Returns true for additive count keys (`e:c:`, `m:c:`) verified against table counts. */
export const isPlainCountKey = (key: string): boolean => startsWithAny(key, plainCountPrefixes);

/** Returns true for max-merged keys: frontiers (`e:f:`), last moves (`e:m:`) and latest activity timestamps (`e:li:`, `e:lu:`). */
export const isMaxMergeKey = (key: string): boolean => startsWithAny(key, maxMergePrefixes);

/** Returns true for monotonic keys that a recount must never lower (`sequence`, `e:f:`, `e:m:`). */
export const isForwardOnlyCounterKey = (key: string): boolean => key === sequenceKey || startsWithAny(key, seqKeyPrefixes);

/** SQL predicate matching plain count keys on `column`. */
export const plainCountKeySql = (column: string): string => `(${likeAny(column, plainCountPrefixes)})`;

/** SQL predicate matching keys that hold a `seq` per product type (`e:f:`, `e:m:`) on `column`. */
export const seqKeySql = (column: string): string => `(${likeAny(column, seqKeyPrefixes)})`;

/** SQL predicate matching activity timestamp keys (`e:li:`, `e:lu:`, epoch ms) on `column`. */
export const activityAtKeySql = (column: string): string => `(${likeAny(column, activityAtPrefixes)})`;

/** SQL predicate matching forward-only keys on `column`. */
export const forwardOnlyCounterKeySql = (column: string): string => `(${column} = '${sequenceKey}' OR ${likeAny(column, seqKeyPrefixes)})`;
