// review:unreviewed

import { PgDialect } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { maxLength } from '#/db/utils/constraints';
import { appErrorHandler } from '#/lib/error';
import '#/modules/activities/activities-module';
import { securityEventMessageSchema } from '#/modules/activities/activity-messages';
import { recordSecurityEvent } from '#/modules/activities/record-security-event';

const emits = vi.spyOn(baseDb, 'execute');
const dialect = new PgDialect();

const emitted = () =>
  emits.mock.calls.map(([query]) => {
    const body = typeof query === 'string' ? undefined : dialect.sqlToQuery(query.getSQL()).params[1];
    return JSON.parse(String(body)) as { details: Record<string, unknown> };
  });
const emittedDetails = () => emitted().map(({ details }) => details);

const app = new Hono<Env>();
app.onError(appErrorHandler);
app.get('/:operationId', (ctx) => {
  ctx.set('operationId', ctx.req.param('operationId'));
  throw new AppError(403, 'forbidden', 'warn');
});
// A rejection inside an organization, after its guards let the request in.
app.get('/organizations/:organizationId/:operationId', (ctx) => {
  ctx.set('operationId', ctx.req.param('operationId'));
  ctx.set('organizationId', ctx.req.param('organizationId'));
  throw new AppError(403, 'forbidden', 'warn');
});
const reject = (operationId: string, ip: string) => app.request(`http://localhost/${operationId}`, { headers: { 'x-forwarded-for': ip } });

describe('authz.denied', () => {
  it('must not let repeated rejections of one requester fill the table: one row per operation and type an hour', async () => {
    for (let attempt = 0; attempt < 5; attempt++) expect((await reject('getSecret', '198.51.100.7')).status).toBe(403);
    await vi.waitFor(() => expect(emits).toHaveBeenCalledTimes(1));

    await reject('updateSecret', '198.51.100.7');
    await reject('getSecret', '192.0.2.44');
    await vi.waitFor(() => expect(emits).toHaveBeenCalledTimes(3));

    // Postgres took each emit: a statement it rejected would reject here.
    await Promise.all(emits.mock.results.map(({ value }) => value));
    expect(emittedDetails()).toEqual([
      { operationId: 'getSecret', type: 'forbidden' },
      { operationId: 'updateSecret', type: 'forbidden' },
      { operationId: 'getSecret', type: 'forbidden' },
    ]);
  });

  it('records the organization the rejected request holds', async () => {
    const organizationId = '019a0000-0000-7000-8000-000000000001';
    await reject('getSecret', '203.0.113.9');
    await reject(`organizations/${organizationId}/getTask`, '203.0.113.9');
    await vi.waitFor(() => expect(emits).toHaveBeenCalledTimes(2));

    await Promise.all(emits.mock.results.map(({ value }) => value));
    const bodies = emitted();
    expect(bodies).toContainEqual(expect.objectContaining({ details: { operationId: 'getSecret', type: 'forbidden' }, organizationId: null }));
    expect(bodies).toContainEqual(expect.objectContaining({ details: { operationId: 'getTask', type: 'forbidden' }, organizationId }));
  });

  it('must not lose an activity to a detail past the bound CDC takes: the string is cut', async () => {
    await recordSecurityEvent('authz.denied', { outcome: 'denied', details: { operationId: 'x'.repeat(300), type: 'forbidden' } });
    await Promise.all(emits.mock.results.map(({ value }) => value));
    const [body] = emitted();
    expect(body.details.operationId).toBe('x'.repeat(maxLength.field));
    expect(securityEventMessageSchema.safeParse(body).success).toBe(true);
  });
});
