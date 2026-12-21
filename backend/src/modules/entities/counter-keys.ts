// review:unreviewed

/** The existing rows of a type at or below a channel: `e:c:{type}`. */
export const entityCountPrefix = 'e:c:';
/** The existing rows of a type homed at the channel itself: `e:c:h:{type}`. */
export const entityCountHomePrefix = 'e:c:h:';
/** The newest sequence value of a type in an organization, on its row: `e:f:{type}`. */
export const frontierPrefix = 'e:f:';
/** A signal's counter on the organization's row, `s:{signal type}`: it only rises, and a recount leaves it alone. */
export const signalCounterPrefix = 's:';
/** The members of a channel at a role: `m:c:{role}`. Two keys are no role: `m:c:total` and `m:c:pending`, the open invitations. */
export const memberCountPrefix = 'm:c:';
/** The members of a channel at any role. */
export const memberTotalKey = `${memberCountPrefix}total`;
/** The open invitations of a channel: every invitation but a declined one. */
export const memberPendingKey = `${memberCountPrefix}pending`;
/** When a row of a type homed at the channel was last created or published, in epoch ms: `e:li:h:{type}`. */
export const lastCreatedPrefix = 'e:li:h:';
/** When a row of a type homed at the channel was last updated, in epoch ms: `e:lu:h:{type}`. */
export const lastUpdatedPrefix = 'e:lu:h:';

const plainCountPrefixes = [entityCountPrefix, memberCountPrefix];
/** Last insert and update timestamps of a type's rows homed at the channel: `e:li:h:{type}`, `e:lu:h:{type}`. */
const activityAtPrefixes = ['e:li:', 'e:lu:'];
const maxMergePrefixes = [...activityAtPrefixes, frontierPrefix];
/** The organization row's sequence reservation counter. */
export const sequenceKey = 'sequence';

const startsWithAny = (key: string, prefixes: string[]) => prefixes.some((prefix) => key.startsWith(prefix));
const likeAny = (column: string, prefixes: string[]) => prefixes.map((prefix) => `${column} LIKE '${prefix}%'`).join(' OR ');

/** Whether a key is a plain count (`e:c:`, `m:c:`): its deltas add up, and only plain counts must equal the tables. */
export const isPlainCountKey = (key: string): boolean => startsWithAny(key, plainCountPrefixes);

/** Whether a key keeps the highest value it was given: a frontier (`e:f:`) or a newest activity time (`e:li:`, `e:lu:`). */
export const isMaxMergeKey = (key: string): boolean => startsWithAny(key, maxMergePrefixes);

/** Whether a recount may never lower a key: values handed out may belong to changes in flight or to deleted rows. */
export const isForwardOnlyCounterKey = (key: string): boolean => key === sequenceKey || key.startsWith(frontierPrefix);

/** The SQL form of `isPlainCountKey`: a parenthesized condition on `column`. */
export const plainCountKeySql = (column: string): string => `(${likeAny(column, plainCountPrefixes)})`;

/** A parenthesized condition on `column`: a frontier key (`e:f:`), whose delta `apply_flush_deltas` reads as a position. */
export const frontierKeySql = (column: string): string => `(${likeAny(column, [frontierPrefix])})`;

/** A parenthesized condition on `column`: a newest activity time key (`e:li:`, `e:lu:`), whose value is epoch ms. */
export const activityAtKeySql = (column: string): string => `(${likeAny(column, activityAtPrefixes)})`;

/** The SQL form of `isForwardOnlyCounterKey`: a parenthesized condition on `column`. */
export const forwardOnlyCounterKeySql = (column: string): string => `(${column} = '${sequenceKey}' OR ${likeAny(column, [frontierPrefix])})`;
