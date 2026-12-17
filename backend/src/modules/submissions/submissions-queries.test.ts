// review:unreviewed

import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { insertSubmission } from '#/modules/submissions/submissions-queries';

const ctx = { var: { db: baseDb } } as DbContext;
const email = 'query-submission-uniqueness@example.com';

describe('submission query uniqueness', () => {
  afterEach(async () => {
    // An exact-match delete leaves the uppercase variant, which trips the unique signup index.
    await baseDb.delete(submissionsTable).where(sql`lower(${submissionsTable.email}) = lower(${email})`);
  });

  it('allows distinct signup kinds for one address', async () => {
    await expect(insertSubmission(ctx, { email, kind: 'waitlist' })).resolves.toMatchObject({ kind: 'waitlist' });
    await expect(insertSubmission(ctx, { email, kind: 'info' })).resolves.toMatchObject({ kind: 'info' });
  });

  it('swallows duplicate signups case-insensitively at the database boundary', async () => {
    await insertSubmission(ctx, { email, kind: 'waitlist' });

    await expect(insertSubmission(ctx, { email: email.toUpperCase(), kind: 'waitlist' })).resolves.toBeUndefined();
  });

  it('allows repeated contact messages', async () => {
    await insertSubmission(ctx, { email, kind: 'contact' });

    await expect(insertSubmission(ctx, { email, kind: 'contact' })).resolves.toMatchObject({ kind: 'contact' });
  });
});
