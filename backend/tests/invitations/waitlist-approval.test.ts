// review:unreviewed

import { eq } from 'drizzle-orm';
import { approveSubmissions, listSubmissions, sendMagicLink } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { maySignUp } from '#/modules/auth/core/invitations/operations/may-sign-up';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { getIsoDate } from '#/utils/iso-date';
import { waitlistApprovedEmail } from '../../emails';
import { defaultHeaders } from '../fixtures';
import { createSystemAdminUser, createTestSession, createTestUser, sentEmails } from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';

setTestConfig({ enabledAuthMethods: ['passkey', 'magic'], selfRegistration: false });

afterEach(async () => await clearDatabase());

describe('Waitlist approval', async () => {
  const call = await createAppClient();

  const adminCookie = async () => createTestSession(await createSystemAdminUser('admin@example.com'));

  const insertWaitlist = async (email: string, values: Partial<typeof submissionsTable.$inferInsert> = {}) => {
    const [row] = await db
      .insert(submissionsTable)
      .values({ email, kind: 'waitlist', ...values })
      .returning();
    return row;
  };

  const approve = async (ids: string[], cookie: string) =>
    dataOf(await call(approveSubmissions, { body: { ids }, headers: { ...defaultHeaders, Cookie: cookie } }));

  const maySignUpAs = (email: string) => maySignUp({ var: { db } }, { email });

  it('admits an approved address to sign up, and must not admit a waitlist address only marked by an organization invitation', async () => {
    const approved = await insertWaitlist('approved@example.com');
    // An organization invitation stamps the entry emailed; a withdrawn invitation must leave no way to sign up.
    await insertWaitlist('invited@example.com', { emailedAt: getIsoDate() });
    await insertWaitlist('waiting@example.com');

    await approve([approved.id], await adminCookie());

    expect(await maySignUpAs('approved@example.com')).toBe(true);
    expect(await maySignUpAs('invited@example.com')).toBe(false);
    expect(await maySignUpAs('waiting@example.com')).toBe(false);

    // The sign-in page sends the approved address its sign-up link.
    const { response } = await call(sendMagicLink, { body: { email: 'approved@example.com' }, headers: defaultHeaders });
    expect(response.status).toBe(204);
    await vi.waitFor(async () => expect(await db.select().from(tokensTable).where(eq(tokensTable.kind, 'magic'))).toHaveLength(1));
  });

  it('emails each approved address once and must not approve another kind or an address an account holds', async () => {
    const cookie = await adminCookie();
    await createTestUser('member@example.com');
    const newcomer = await insertWaitlist('newcomer@example.com');
    const member = await insertWaitlist('member@example.com');
    const [info] = await db.insert(submissionsTable).values({ email: 'newcomer@example.com', kind: 'info' }).returning();

    expect((await approve([newcomer.id, member.id, info.id], cookie)).rejectedIds).toEqual([member.id, info.id]);
    expect((await approve([newcomer.id], cookie)).rejectedIds).toEqual([newcomer.id]);

    expect(sentEmails().filter(({ template }) => template === waitlistApprovedEmail)).toEqual([
      expect.objectContaining({ recipient: expect.objectContaining({ email: 'newcomer@example.com' }) }),
    ]);
    const listed = dataOf(await call(listSubmissions, { query: {}, headers: { ...defaultHeaders, Cookie: cookie } })).results;
    expect(listed.filter(({ invited }) => invited).map(({ id }) => id)).toEqual([newcomer.id]);
  });
});
