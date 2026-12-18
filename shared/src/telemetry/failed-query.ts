// review:unreviewed

import { isRecord } from '../utils/as-record.ts';

const failedQueryPrefix = 'Failed query: ';

/** Stands for a failed query's SQL and values when the database's own reason is missing. */
export const redactedFailedQuery = `${failedQueryPrefix}[REDACTED]`;

/** Drizzle's `Failed query: <sql>` text, with params under `paramsInErrors`, up to the first stack frame. */
const failedQueryPattern = /Failed query: [\s\S]*?(?=\n {4}at |$)/g;

/** True for a `DrizzleQueryError` message, which holds the SQL and, under `paramsInErrors`, every bound value. */
export const isFailedQueryMessage = (message: string): boolean => message.startsWith(failedQueryPrefix);

/**
 * Redacts the SQL and values of every failed query a text quotes: the values can hold tokens and email addresses.
 * @returns The text as it is when it quotes no failed query.
 */
export const redactFailedQuery = (text: string): string =>
  text.includes(failedQueryPrefix) ? text.replace(failedQueryPattern, redactedFailedQuery) : text;

/**
 * The database's reason from the cause Drizzle wraps: a failed query's message without its SQL or values.
 * A connection refused at every address of a host name has an empty message, and its code tells the reason.
 */
export const failedQueryReason = (cause: unknown): string => {
  if (!isRecord(cause)) return redactedFailedQuery;
  if (typeof cause.message === 'string' && cause.message) return cause.message;
  return typeof cause.code === 'string' ? cause.code : redactedFailedQuery;
};

/**
 * `stack` with `replacement` wherever it quotes `message`: a stack opens with its error's message.
 * @param message - The error's message; an empty one leaves the stack as it is.
 */
export const replaceInStack = (stack: string, message: string, replacement: string): string =>
  message ? stack.split(message).join(replacement) : stack;

/** A failed query rebuilt without its SQL and values, for logs and traces; any other value is returned as it is. */
export const withoutFailedQuery = (err: unknown): unknown => {
  if (!(err instanceof Error) || !isFailedQueryMessage(err.message)) return err;
  const reason = failedQueryReason(err.cause);
  const safe = new Error(reason, { cause: err.cause });
  safe.name = err.name;
  safe.stack = err.stack && replaceInStack(err.stack, err.message, reason);
  return safe;
};
