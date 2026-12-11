// review status:unreviewed

import { nanoid } from 'nanoid';
import { appConfig } from 'shared';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defaultHeaders } from '../fixtures';
import type { ErrorResponse } from '../helpers';
import { failRequestInserts } from './helpers';

const testMode = appConfig.mode;

/** Sends a request whose insert Postgres refuses (see `failRequestInserts`), in the given app mode. */
const failQueryIn = async (mode: typeof appConfig.mode) => {
  Reflect.set(appConfig, 'mode', mode);
  const { baseApp } = await import('#/routes');
  // Built at run time: the test proves this value never reaches the client.
  const marker = `marker_${nanoid(16)}`;
  const response = await baseApp.request('/requests', {
    method: 'POST',
    headers: defaultHeaders,
    body: JSON.stringify({ email: `${nanoid(8)}@example.test`, kind: 'contact', message: `failing:${marker}` }),
  });
  const text = await response.text();
  return { status: response.status, text, marker, body: JSON.parse(text) as ErrorResponse };
};

/** A server error's message, with a failed query's SQL and values, reaches a client only in development and tests. */
describe('Server error messages', () => {
  let undoFailingInserts: () => Promise<void>;

  beforeAll(async () => {
    undoFailingInserts = await failRequestInserts();
  });

  afterAll(async () => await undoFailingInserts());

  afterEach(() => {
    Reflect.set(appConfig, 'mode', testMode);
  });

  it('must not reveal a failed query via a server error outside development', async () => {
    for (const mode of ['staging', 'tunnel', 'production'] as const) {
      const { status, text, marker, body } = await failQueryIn(mode);

      expect(status, mode).toBe(500);
      expect(body.detail, mode).toBe('Internal server error');
      expect(text, mode).not.toContain(marker);
      expect(text.toLowerCase(), mode).not.toMatch(/failed query|insert into/);
    }
  });

  it('shows the server message in development (positive control)', async () => {
    const { status, body } = await failQueryIn('development');

    expect(status).toBe(500);
    expect(body.detail).toMatch(/^Failed query: insert into/);
  });
});
