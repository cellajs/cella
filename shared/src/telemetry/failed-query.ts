// review:unreviewed

import { isRecord } from '../utils/as-record.ts';

const failedQueryPrefix = 'Failed query: ';

/** Stands for the database's reason where the cause of a failed query states none. */
const unknownReason = 'Failed query';

/**
 * True for a `DrizzleQueryError` message: the SQL with its placeholders. It holds no bound value, since
 * `createPgConnection` keeps Drizzle's `paramsInErrors` off.
 */
export const isFailedQueryMessage = (message: string): boolean => message.startsWith(failedQueryPrefix);

/**
 * The database's reason for a failed query, read from the cause Drizzle wraps.
 * @returns `cause.code` when `message` is empty (e.g. a multi-address connection failure).
 */
export const failedQueryReason = (cause: unknown): string => {
  if (!isRecord(cause)) return unknownReason;
  if (typeof cause.message === 'string' && cause.message) return cause.message;
  return typeof cause.code === 'string' ? cause.code : unknownReason;
};

/**
 * Replaces `message` occurrences in `stack` with `replacement`.
 * @param message - Error message; an empty string returns `stack` unchanged.
 */
export const replaceInStack = (stack: string, message: string, replacement: string): string =>
  message ? stack.split(message).join(replacement) : stack;

/**
 * A failed query rebuilt with the database's reason as its message, for a span or a crash report: both keep an
 * error's message and drop its cause. Any other value is returned as it is.
 */
export const withoutFailedQuery = (err: unknown): unknown => {
  if (!(err instanceof Error) || !isFailedQueryMessage(err.message)) return err;
  const reason = failedQueryReason(err.cause);
  const safe = new Error(reason, { cause: err.cause });
  safe.name = err.name;
  safe.stack = err.stack && replaceInStack(err.stack, err.message, reason);
  return safe;
};
