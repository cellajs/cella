// review:unreviewed

import { describe, expect, it } from 'vitest';
import { failedLookup } from '../testing/telemetry.ts';
import { withoutFailedQuery } from './failed-query.ts';

describe('withoutFailedQuery', () => {
  it("states the database's reason as the message and in the stack, and keeps the name and the cause", () => {
    const { sql, reason, error } = failedLookup();

    const safe = withoutFailedQuery(error);

    expect(safe).toMatchObject({ name: 'DrizzleQueryError', message: reason, cause: error.cause });
    expect((safe as Error).stack).toMatch(new RegExp(`^DrizzleQueryError: ${reason}\n {4}at `));
    expect((safe as Error).stack).not.toContain(sql);
  });

  it('states the code of a rejected connection, whose message is empty when the host has several addresses', () => {
    const rejected = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
    expect(withoutFailedQuery(new Error('Failed query: select 1', { cause: rejected }))).toMatchObject({ message: 'ECONNREFUSED' });
  });

  it('returns any other thrown value as it is', () => {
    const error = new Error('Failed query without values');
    expect(withoutFailedQuery(error)).toBe(error);
    expect(withoutFailedQuery('text')).toBe('text');
  });
});
