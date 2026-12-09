/** The live rows of a type in a channel's subtree: `e:c:{type}`. */
export const entityCountPrefix = 'e:c:';
/** The live rows of a type homed at the channel itself: `e:c:h:{type}`. */
export const entityCountHomePrefix = 'e:c:h:';
/** The newest sequence position of a type in an organization, on its row: `e:f:{type}`. */
export const frontierPrefix = 'e:f:';
/** A signal's version on the organization's row, `s:{signal type}`: it only rises, and a recount leaves it alone. */
export const signalVersionPrefix = 's:';

const plainCountPrefixes = [entityCountPrefix, 'm:c:'];
/** Last insert and update timestamps of a type's rows homed at the channel: `e:li:h:{type}`, `e:lu:h:{type}`. */
const stampPrefixes = ['e:li:', 'e:lu:'];
const maxMergePrefixes = [...stampPrefixes, frontierPrefix];
/** The organization row's sequence reservation counter. */
const sequenceKey = 'sequence';

const startsWithAny = (key: string, prefixes: string[]) => prefixes.some((prefix) => key.startsWith(prefix));
const likeAny = (column: string, prefixes: string[]) => prefixes.map((prefix) => `${column} LIKE '${prefix}%'`).join(' OR ');

/** Whether a key is a plain count (`e:c:`, `m:c:`): its deltas add up, and only plain counts must equal the tables. */
export const isPlainCountKey = (key: string): boolean => startsWithAny(key, plainCountPrefixes);

/** Whether a key keeps the highest value it was given: a frontier (`e:f:`) or an activity stamp (`e:li:`, `e:lu:`). */
export const isMaxMergeKey = (key: string): boolean => startsWithAny(key, maxMergePrefixes);

/** Whether a recount may never lower a key: values handed out may belong to changes in flight or to deleted rows. */
export const isForwardOnlyCounterKey = (key: string): boolean => key === sequenceKey || key.startsWith(frontierPrefix);

/** The SQL form of `isPlainCountKey`: a parenthesized condition on `column`. */
export const plainCountKeySql = (column: string): string => `(${likeAny(column, plainCountPrefixes)})`;

/** The SQL form of `isMaxMergeKey`, a parenthesized condition on `column`; `apply_count_deltas` merges by it. */
export const maxMergeKeySql = (column: string): string => `(${likeAny(column, maxMergePrefixes)})`;

/** The SQL form of `isForwardOnlyCounterKey`: a parenthesized condition on `column`. */
export const forwardOnlyCounterKeySql = (column: string): string => `(${column} = '${sequenceKey}' OR ${likeAny(column, [frontierPrefix])})`;
