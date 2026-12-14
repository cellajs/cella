// review:unreviewed

import { DrizzleQueryError } from 'drizzle-orm';
import { Client, type ClientConfig, DatabaseError, type QueryResultRow } from 'pg';

// No `#/env` import: CDC and the Yjs relay open their pools with this client too.

/** Errors a pool's client gave from a connect or a statement: the driver's or the server's, never a caller's own. */
const driverErrors = new WeakSet<Error>();

/** One ask's deadline (connect included), the wait before a second ask, and the grace for an answer in flight. */
const askRules = { answerMs: 2_000, againMs: 3_000, lateAnswerMs: 1_000 } as const;

/** Backend states of a statement that has ended: an answer still missing is late or lost. */
const endedStates = new Set(['idle', 'idle in transaction', 'idle in transaction (aborted)']);

/** Runs one statement on a fresh connection: rows, `refused` on a server error, or undefined with no answer in time. */
async function askOwnConnection<R extends QueryResultRow>(
  config: ClientConfig,
  text: string,
  values: unknown[] = [],
): Promise<R[] | 'refused' | undefined> {
  const ask = new Client({ ...config, connectionTimeoutMillis: askRules.answerMs, query_timeout: askRules.answerMs });
  ask.on('error', () => undefined);
  const asking = (async () => {
    await ask.connect();
    return (await ask.query<R>(text, values)).rows;
  })().catch((error: unknown) => (error instanceof DatabaseError ? ('refused' as const) : undefined));
  let timer: NodeJS.Timeout | undefined;
  const silence = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), askRules.answerMs);
  });
  try {
    return await Promise.race([asking, silence]);
  } finally {
    clearTimeout(timer);
    // A frozen server never answers the end.
    void ask.end().catch(() => undefined);
  }
}

/**
 * The state of backend `pid` in `pg_stat_activity`, read as the same role, which sees its own sessions' state.
 * @returns `gone` for no such backend, `unknown` when refused or hidden, undefined without an answer in time.
 */
async function backendState(config: ClientConfig, pid: number): Promise<string | undefined> {
  const answer = await askOwnConnection<{ state: string | null }>(config, 'select state from pg_stat_activity where pid = $1', [pid]);
  if (answer === undefined) return undefined;
  if (answer === 'refused') return 'unknown';
  return answer[0] ? (answer[0].state ?? 'unknown') : 'gone';
}

/** Whether the server answers within `answerMs` on a fresh connection, outside the pool and its frozen connections. */
export const databaseAnswers = async (config: ClientConfig): Promise<boolean> => Array.isArray(await askOwnConnection(config, 'select 1'));

/** A pool client's options: node-postgres's, and the deadline `DriverClient` keeps. */
export interface DriverClientConfig extends ClientConfig {
  /** Milliseconds a statement may go unanswered before the client asks after its backend; absent = no limit. */
  clientDeadlineMs?: number;
}

/**
 * The client of every pool `createPgConnection` opens; it marks its errors for `isDatabaseUnavailable`.
 * Past `clientDeadlineMs` it ends the connection only when the backend is gone or idle, or two asks get no answer.
 */
export class DriverClient extends Client {
  /** The backend's process id, from the server's key data: set on connect, null before. */
  declare readonly processID: number | null;
  readonly #config: DriverClientConfig;

  constructor(config: DriverClientConfig = {}) {
    super(config);
    this.#config = config;
  }

  // biome-ignore lint/suspicious/noExplicitAny: one forwarder for both forms of node-postgres's `connect`.
  override connect(...args: any[]): any {
    const callback = args[0];
    if (typeof callback === 'function') {
      return super.connect((error: Error | null, client?: Client) => {
        if (error) driverErrors.add(error);
        callback(error, client);
      });
    }
    return super.connect().catch((error: unknown) => {
      if (error instanceof Error) driverErrors.add(error);
      throw error;
    });
  }

  // biome-ignore lint/suspicious/noExplicitAny: one forwarder for every overload of node-postgres's `query`.
  override query(...args: any[]): any {
    let answered = false;
    let timer: NodeJS.Timeout | undefined;
    const settle = (error: unknown) => {
      answered = true;
      clearTimeout(timer);
      if (error instanceof Error) driverErrors.add(error);
    };
    const callback = args.at(-1);
    if (typeof callback === 'function') {
      args[args.length - 1] = (error: unknown, result: unknown) => {
        settle(error);
        callback(error, result);
      };
    }
    const answer = Reflect.apply(super.query, this, args);
    if (typeof callback !== 'function') {
      // A submittable (a cursor) answers through its own events: none runs on these pools.
      if (answer instanceof Promise) answer.then(() => settle(undefined), settle);
      else settle(undefined);
    }
    // Armed once the driver holds the statement, unref'd: it never outlives the statement or holds the process.
    const deadlineMs = this.#config.clientDeadlineMs;
    if (deadlineMs && !answered) {
      const arm = (ms: number, next: () => void) => {
        timer = setTimeout(next, ms);
        timer.unref();
      };
      const end = () => {
        if (!answered) this.end().catch(() => undefined);
      };
      const check = async (silentAsks: number) => {
        if (answered || this.processID === null) return;
        const state = await backendState(this.#config, this.processID);
        if (answered) return;
        if (state === undefined) {
          if (silentAsks) end();
          else arm(askRules.againMs, () => void check(1));
        } else if (state === 'gone' || endedStates.has(state)) arm(askRules.lateAnswerMs, end);
        else arm(deadlineMs, () => void check(0));
      };
      arm(deadlineMs, () => void check(0));
    }
    return answer;
  }
}

/**
 * SQLSTATEs of a server that cannot serve now: shutting down or starting, out of connections or out of disk.
 * A write refused in a read-only transaction (25006) is the calling code's fault: every tenant read opens `BEGIN READ ONLY`.
 */
const unavailableStates = new Set(['57P01', '57P02', '57P03', '53300', '53100']);

/** Node's codes for a connection never made or cut; they are the database's only on a chain with a database error. */
const connectionCodes = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * How node-postgres's and pg-pool's code-less errors begin for a connection lost, never made or past its deadline.
 * A server's error has a code and is never matched here: its message quotes the caller's values.
 */
const unavailableMessages = [
  'Connection terminated',
  'timeout exceeded when trying to connect',
  'Cannot use a pool after calling end',
  'Query read timeout',
  'Client has encountered a connection error',
  'Client was closed and is not queryable',
];

const isDatabaseError = (error: Error) => error instanceof DrizzleQueryError || error instanceof DatabaseError || driverErrors.has(error);

/**
 * Whether the error or one down its `cause` chain says the database is unreachable or late: a retry may pass.
 * A statement the server cancelled for its own timeout (57014) is no outage.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  const chain: Error[] = [];
  for (let current = error; chain.length < 5 && current instanceof Error; current = current.cause) chain.push(current);
  const fromDatabase = chain.some(isDatabaseError);
  return chain.some((link) => {
    const code = 'code' in link && typeof link.code === 'string' ? link.code : '';
    if (unavailableStates.has(code) || code.startsWith('08')) return true;
    if (code) return fromDatabase && connectionCodes.has(code);
    return unavailableMessages.some((known) => link.message.startsWith(known));
  });
}
