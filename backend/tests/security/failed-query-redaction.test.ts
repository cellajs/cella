// review:unreviewed

import { DrizzleQueryError, sql } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { toClientError } from '#/lib/error-handler';
import { collectingExporter, defaultHeaders, type ExportedSpan } from '../fixtures';
import { failedInsertReason, failSubmissionInserts } from './helpers';

// The backend's `baseLog`, built the way the app builds it but writing its lines to `logged`.
const logged = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('#/lib/pino', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#/lib/pino')>();
  const { createLog, createLogger } = await import('shared/telemetry/pino');
  const { secretLogKeys } = await import('#/lib/redact-keys');
  const logger = createLogger({
    level: 'info',
    secretKeys: secretLogKeys,
    destination: { write: (line: string) => logged.lines.push(line) },
  });
  return { ...actual, baseLog: createLog(logger) };
});

/** `paramsInErrors` stays off in `createPgConnection`: no exit has to take a bound value out of a failed query's error. */
describe('failed queries at the source', () => {
  it('must not put a bound value in the error of a failed query, on the client or in a transaction', async () => {
    const { baseDb } = await import('#/db/db');
    const { transactionOpenedWith } = await import('#/db/create-pg-connection');
    // Built at run time: the test proves this value never reaches the error.
    const secret = `leak_${nanoid(24)}`;
    const failing = sql`select ${secret}::text from "no_such_table"`;

    const failures: unknown[] = [
      await baseDb.execute(failing).catch((error: unknown) => error),
      await transactionOpenedWith(baseDb, 'BEGIN', (tx) => tx.execute(failing)).catch((error: unknown) => error),
    ];

    for (const failure of failures) {
      if (!(failure instanceof DrizzleQueryError)) throw new Error('The failed query threw no DrizzleQueryError');
      const { message, stack, params } = failure;
      expect(JSON.stringify({ message, stack, params })).not.toContain(secret);
      // Positive control: the error states the SQL with its placeholder.
      expect(message).toContain('select $1::text from "no_such_table"');
    }
  });
});

/** A failed query's error holds its SQL: the log line and span event state what the database said. */
describe('failed queries in telemetry', () => {
  const exported: ExportedSpan[] = [];
  // Built at run time: the test proves this value never leaves the process.
  const secret = `leak_${nanoid(24)}`;
  let status = 0;

  beforeAll(async () => {
    const undoFailingInserts = await failSubmissionInserts();
    const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
    otel.start();
    const { apiApp } = await import('#/routes');

    // Postgres rejects the insert of this contact message. The query fails with its values bound.
    const response = await apiApp.request('/submissions', {
      method: 'POST',
      headers: defaultHeaders,
      body: JSON.stringify({ email: `${nanoid(8)}@example.test`, kind: 'contact', message: `failing:${secret}` }),
    });
    status = response.status;
    await otel.shutdown();
    await undoFailingInserts();
  });

  afterAll(() => {
    logged.lines.length = 0;
  });

  it('must not log a request value via a failed query', () => {
    expect(status).toBe(500);
    expect(logged.lines.join('\n')).not.toContain(secret);

    // Positive control: toClientError logged the failure with the database's reason.
    const errorLine = logged.lines
      .map((line) => JSON.parse(line) as { msg?: string; err?: { type?: string; message?: string } })
      .find((line) => line.err?.type === 'DrizzleQueryError');
    expect(errorLine?.msg).toBe('DrizzleQueryError: server_error');
    expect(errorLine?.err?.message).toBe(failedInsertReason);
  });

  it('must not export a request value via a failed query', () => {
    const spans = exported.map(({ name, attributes, events, status }) => ({ name, attributes, events, status }));
    expect(JSON.stringify(spans)).not.toContain(secret);

    // Positive control: the request span recorded the exception with the database's reason.
    const exception = exported.flatMap((span) => span.events).find((event) => event.attributes?.['exception.type'] === 'DrizzleQueryError');
    expect(exception?.attributes?.['exception.message']).toBe(failedInsertReason);
    expect(exception?.attributes?.['exception.stacktrace']).toMatch(/^DrizzleQueryError: insert rejected/);
  });
});

/** A unique violation's `detail` states the colliding value: the error log line keeps only the code and constraint. */
describe('rejected writes in the error log', () => {
  it("must not log a colliding value via a database error's detail", () => {
    // Built at run time: the test proves this value never reaches a log line.
    const taken = `taken_${nanoid(16)}@example.test`;
    const cause = Object.assign(new Error('duplicate key value violates unique constraint "emails_email_unique"'), {
      code: '23505',
      constraint: 'emails_email_unique',
      detail: `Key (email)=(${taken}) already exists.`,
    });
    const rejected = new DrizzleQueryError('insert into "emails" ("email") values ($1)', [taken], cause);

    expect(toClientError(rejected)).toMatchObject({ status: 409, type: 'resource_already_exists' });
    const lines = logged.lines.filter((line) => line.includes('resource_already_exists'));
    expect(lines).toHaveLength(1);
    expect(lines.join('\n')).not.toContain(taken);
    // Positive control: the line states the database's code and constraint.
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({ pgCode: '23505', pgConstraint: 'emails_email_unique' });
  });
});
