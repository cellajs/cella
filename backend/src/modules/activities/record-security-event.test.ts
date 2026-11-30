import { PgDialect } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { appErrorHandler } from '#/lib/error';
import '#/modules/activities/activities-module';

const emits = vi.spyOn(baseDb, 'execute');
const dialect = new PgDialect();

/** The `details` of each security event emitted so far, read from the message body. */
const emittedDetails = () =>
  emits.mock.calls.map(([query]) => {
    const body = typeof query === 'string' ? undefined : dialect.sqlToQuery(query.getSQL()).params[1];
    return JSON.parse(String(body)).details;
  });

/** A route per operation that refuses every request with a 403, as a guard does. */
const app = new Hono<Env>();
app.onError(appErrorHandler);
app.get('/:operationId', (ctx) => {
  ctx.set('operationId', ctx.req.param('operationId'));
  throw new AppError(403, 'forbidden', 'warn');
});
const refuse = (operationId: string, ip: string) => app.request(`http://localhost/${operationId}`, { headers: { 'x-forwarded-for': ip } });

describe('authz.denied', () => {
  it('must not let repeated refusals of one requester fill the table: one row per operation and type an hour', async () => {
    for (let attempt = 0; attempt < 5; attempt++) expect((await refuse('getSecret', '198.51.100.7')).status).toBe(403);
    await vi.waitFor(() => expect(emits).toHaveBeenCalledTimes(1));

    // Another operation, then another requester, each records again.
    await refuse('updateSecret', '198.51.100.7');
    await refuse('getSecret', '192.0.2.44');
    await vi.waitFor(() => expect(emits).toHaveBeenCalledTimes(3));

    // Postgres took each emit: a statement it refused would reject here.
    await Promise.all(emits.mock.results.map(({ value }) => value));
    expect(emittedDetails()).toEqual([
      { operationId: 'getSecret', type: 'forbidden' },
      { operationId: 'updateSecret', type: 'forbidden' },
      { operationId: 'getSecret', type: 'forbidden' },
    ]);
  });
});
