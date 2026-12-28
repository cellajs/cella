// review:unreviewed

import { randomUUID } from 'node:crypto';
import { context, propagation, trace } from '@opentelemetry/api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectingLogger, failedLookup } from '../testing/telemetry.ts';
import { createOtelSDK } from './otel.ts';
import { toLogRecord } from './otel-log-transport.ts';
import { createLog } from './pino.ts';

describe('createLogger', () => {
  it('must not leak a secret via a logged key or a logged url', () => {
    const { logger, lines, parsed } = collectingLogger(['token']);

    logger.info({
      msg: 'request',
      url: '/api/auth/invoke-token/magic/path_secret?page=2&state=query_secret',
      token: 'root_secret',
      meta: { token: 'nested_secret', provider: 'surfconext' },
      userId: 'u1',
    });

    const written = lines.join('\n');
    for (const secret of ['path_secret', 'query_secret', 'root_secret', 'nested_secret']) {
      expect(written).not.toContain(secret);
    }
    const [line = {}] = parsed();
    expect(line.url).toBe('/api/auth/invoke-token/magic/[REDACTED]?page=2&state=[REDACTED]');
    expect(line.token).toBe('[REDACTED]');
    // Positive control: the rest of the line survives.
    expect(line.userId).toBe('u1');
    expect(line.meta).toEqual({ token: '[REDACTED]', provider: 'surfconext' });
  });

  it('must not log a token via a message or an error message', () => {
    const { logger, lines, parsed } = collectingLogger();
    // Built at run time: the test proves these values never reach a log line.
    const [codeSecret, pathSecret, causeSecret] = [randomUUID(), randomUUID(), randomUUID()];
    const cause = new Error(`GET https://app.example/me/unsubscribe?token=${causeSecret} returned 502`);

    createLog(logger).warn(`SSO callback https://app.example/auth/sso/callback?code=${codeSecret} failed`, {
      err: new Error(`fetch /api/auth/invoke-token/magic/${pathSecret} failed`, { cause }),
    });

    const written = lines.join('\n');
    for (const secret of [codeSecret, pathSecret, causeSecret]) expect(written).not.toContain(secret);
    // Positive control: the routes and the rest of the text survive.
    const [line] = parsed();
    expect(line?.msg).toBe('SSO callback https://app.example/auth/sso/callback?code=[REDACTED] failed');
    expect(line?.err).toMatchObject({
      message: 'fetch /api/auth/invoke-token/magic/[REDACTED] failed',
      cause: { message: 'GET https://app.example/me/unsubscribe?token=[REDACTED] returned 502' },
    });
  });

  it('must not log a secret via a string under any key, a secret key at any depth or a message on the logger itself', () => {
    const { logger, lines, parsed } = collectingLogger(['token']);
    // Built at run time: the test proves these values never reach a log line.
    const [textSecret, bodySecret, deepSecret, messageSecret, bindingSecret] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];

    createLog(logger).warn('Federation code exchange failed', {
      error: `request to https://idp.example/token?code=${textSecret} failed`,
      response: { body: `redirected to /auth/invoke-token/magic/${bodySecret}` },
      data: { user: { token: deepSecret, id: 'u1' } },
    });
    logger.child({ origin: `https://app.example/cb?state=${bindingSecret}` }).info({ a: 1 }, `GET /me/unsubscribe?token=${messageSecret}`);

    const written = lines.join('\n');
    for (const secret of [textSecret, bodySecret, deepSecret, messageSecret, bindingSecret]) expect(written).not.toContain(secret);
    // Positive control: both lines are written, with the text around each secret and the values beside it.
    const [first, second] = parsed();
    expect(first).toMatchObject({
      error: 'request to https://idp.example/token?code=[REDACTED] failed',
      data: { user: { token: '[REDACTED]', id: 'u1' } },
    });
    expect(second).toMatchObject({ a: 1, msg: 'GET /me/unsubscribe?token=[REDACTED]', origin: 'https://app.example/cb?state=[REDACTED]' });
  });

  it('redacts through the level facade the services log with', () => {
    const { logger, parsed } = collectingLogger(['token']);

    createLog(logger).warn('oauth callback failed', { token: 'facade_secret', url: '/cb?code=code_secret' });

    const [line] = parsed();
    expect(JSON.stringify(line)).not.toMatch(/facade_secret|code_secret/);
    expect(line?.msg).toBe('oauth callback failed');
  });

  it('repeats a line whose span holds its exception apart: the `repeated` of another line of its message counts no crash', () => {
    vi.useFakeTimers();
    try {
      const { logger, parsed } = collectingLogger();
      const log = createLog(logger);
      log.error('Error: server_error', { spanHoldsException: true });
      log.error('Error: server_error');
      log.error('Error: server_error', { spanHoldsException: true });
      vi.advanceTimersByTime(30_000);
      log.error('Error: server_error');

      expect(parsed().map(({ spanHoldsException, repeated }) => [spanHoldsException, repeated])).toEqual([
        [true, undefined],
        [undefined, undefined],
        [undefined, undefined],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('trace link on exported logs', () => {
  afterEach(() => {
    trace.disable();
    context.disable();
    propagation.disable();
  });

  it('links a line logged inside a span to that span once the transport has read it', async () => {
    const otel = createOtelSDK({
      service: { name: 'test-service' },
      spanProcessors: [{ onStart: () => {}, onEnd: () => {}, forceFlush: async () => {}, shutdown: async () => {} }],
    });
    otel.start();
    const { logger, parsed } = collectingLogger();

    const spanContext = trace.getTracer('test').startActiveSpan('work', (span) => {
      logger.info({ msg: 'inside the span' });
      span.end();
      return span.spanContext();
    });
    logger.info({ msg: 'outside any span' });
    await otel.shutdown();

    const [inside = {}, outside = {}] = parsed();
    const pinoConfig = { messageKey: 'msg', levels: logger.levels };
    const record = toLogRecord(inside, pinoConfig);
    expect(trace.getSpanContext(record.context)).toMatchObject({ traceId: spanContext.traceId, spanId: spanContext.spanId });
    // The ids move from the attributes into the record's own trace fields.
    expect(record.attributes).not.toHaveProperty('trace_id');
    // Positive control: a line outside a span carries no ids and gets no link.
    expect(outside).not.toHaveProperty('trace_id');
    expect(trace.getSpanContext(toLogRecord(outside, pinoConfig).context)).toBeUndefined();
  });
});

// A monitor joins a log record to spans, and counts it per tenant kind, by ids under the keys spans use.
describe('ids on exported logs', () => {
  it.each([
    ['the organization and its tenant kind', { organizationId: 'o1', tenantKind: 'test' }, { 'organization.id': 'o1', 'tenant.kind': 'test' }],
    ['the user', { userId: 'u1' }, { 'user.id': 'u1' }],
    ['the request', { requestId: 'r1' }, { 'request.id': 'r1' }],
    ['no sign-in session', { sessionId: 's1' }, {}],
    ['a key outside the table as written', { itemCount: 2, 'activity.subject_id': 'a1' }, { itemCount: 2, 'activity.subject_id': 'a1' }],
    ['a dotted key over its camelCase twin', { 'user.id': 'u2', userId: 'u1' }, { 'user.id': 'u2' }],
    ['a dotted key over its camelCase twin written first', { organizationId: 'o1', 'organization.id': 'o2' }, { 'organization.id': 'o2' }],
  ])('identifies %s', (_name, fields, attributes) => {
    const record = toLogRecord({ time: 1, level: 30, msg: 'Done', ...fields }, { messageKey: 'msg', levels: { labels: { 30: 'info' } } });
    expect(record.attributes).toEqual(attributes);
  });
});

describe('failed queries in log lines', () => {
  type LoggedError = { type?: string; message?: string; stack?: string; cause?: LoggedError } & Record<string, unknown>;

  it.each(['err', 'error'])("states the database's reason for a failed query logged under `%s`, without its SQL", (key) => {
    const { logger, lines, parsed } = collectingLogger();
    const { reason, sql, error } = failedLookup();

    createLog(logger).error('Unsubscribe failed', { [key]: error, userId: 'u1' });

    expect(lines.join('\n')).not.toContain(sql);
    // The line keeps what Postgres said, under the error's own name, with its cause.
    const [line] = parsed();
    const logged = line?.[key] as LoggedError;
    expect(logged).toMatchObject({ type: 'DrizzleQueryError', message: reason, cause: { message: reason, code: '22021' } });
    expect(logged.stack).toMatch(/^DrizzleQueryError: invalid byte sequence .*\n {4}at /);
    expect(line?.userId).toBe('u1');
  });

  it("must not log the values of a failed query via the database's detail", () => {
    const { logger, lines, parsed } = collectingLogger();
    const reason = 'duplicate key value violates unique constraint "emails_email_unique"';
    const { secret, error } = failedLookup((value) =>
      Object.assign(new Error(reason), {
        code: '23505',
        constraint: 'emails_email_unique',
        detail: `Key (email)=(${value}) already exists.`,
        where: `SQL statement "insert into emails values ('${value}')"`,
        internalQuery: `insert into emails values ('${value}')`,
      }),
    );

    createLog(logger).error('Sign-up failed', { err: new Error('Could not sign up', { cause: error }) });

    expect(lines.join('\n')).not.toContain(secret);
    // Positive control: the reason, the code and the constraint stay, also under a wrapping error.
    const err = parsed()[0]?.err as LoggedError;
    expect(err.cause).toMatchObject({ message: reason, cause: { message: reason, code: '23505', constraint: 'emails_email_unique' } });
  });
});
