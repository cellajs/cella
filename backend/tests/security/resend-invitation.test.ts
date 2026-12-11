// review status:unreviewed

import { and, eq, sql } from 'drizzle-orm';
import { inviteMembers, openLinkToken, resendInvitation, resendInvitationWithToken } from 'sdk';
import { appConfig, type Language } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { defaultRestrictions } from '#/modules/tenants/tenant-restrictions';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { hashToken } from '#/utils/hash-token';
import { getIsoDate } from '#/utils/iso-date';
import { memberInviteWithTokenEmail, systemInviteEmail } from '../../emails';
import { adminRole, defaultHeaders, memberRole, overrideConfig } from '../fixtures';
import {
  createOrganizationAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  emailedLink,
  expectRefusal,
  failNextEmailSend,
  insertTestToken,
  openHeldLink,
  sentEmails,
} from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'] });

const invitedEmail = 'invitee@example.com';

afterEach(async () => await clearSecurityTestData());

const invitationTokensOf = (email: string) =>
  db
    .select()
    .from(tokensTable)
    .where(and(eq(tokensTable.kind, 'invitation'), eq(tokensTable.email, email)));

const emailedRawToken = () => {
  const { url, token } = emailedLink('inviteLink');
  expect(url.startsWith(`${appConfig.apiAuthUrl}/invoke-token/invitation/`)).toBe(true);
  return token;
};

/** An expired system invitation, with no membership row, for an address without an account. */
const createSystemInvitation = async (email: string, createdBy: string) =>
  (await insertTestToken('invitation', { email }, { createdBy, expiresInMs: -60_000 })).row;

describe('Resend an invitation', async () => {
  const call = await createAppClient();

  /** A membership invitation whose emailed link expired: the state in which an invitee asks for a new link. */
  const expiredInvitation = async () => {
    const organization = await createTestOrganization();
    const inviter = await createOrganizationAdminUser('inviter@example.com', organization.id, adminRole, organization.tenantId);
    const invitation = await createInvitation({ organization, email: invitedEmail, createdBy: inviter.id });
    const [token] = await db
      .update(tokensTable)
      .set({ expiresAt: new Date(Date.now() - 60_000).toISOString() })
      .where(eq(tokensTable.id, invitation.token.id))
      .returning();
    return { organization, inviter, ...invitation, token };
  };

  const resend = (body: { tokenId: string }) => call(resendInvitationWithToken, { body, headers: defaultHeaders });

  const invoke = (token: string) => call(openLinkToken, { path: { kind: 'invitation', token }, headers: defaultHeaders });

  it('re-sends a pending invitation with one fresh link that works, and retires the old link', async () => {
    const { token, rawToken, inactiveMembership } = await expiredInvitation();

    const { response } = await resend({ tokenId: token.id });
    expect(response.status).toBe(204);

    expect(mailer.sendEmails).toHaveBeenCalledTimes(1);
    const recipient = expect.objectContaining({ email: invitedEmail });
    expect(sentEmails()).toEqual([expect.objectContaining({ template: memberInviteWithTokenEmail, recipient })]);

    const tokens = await invitationTokensOf(invitedEmail);
    expect(tokens).toHaveLength(1);
    const [fresh] = tokens;
    expect(fresh.id).not.toBe(token.id);
    expect(fresh).toMatchObject({ invitationId: inactiveMembership.id, redeemedAt: null, singleUseToken: null });
    expect(new Date(fresh.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
    const rawFresh = emailedRawToken();
    expect(fresh.secretHash).toBe(hashToken(rawFresh));

    const opened = await openHeldLink('invitation', rawFresh);
    expect(opened.response.status).toBe(200);
    expect(opened.redirectUrl).toBe(`${appConfig.frontendUrl}/auth/authenticate?tokenId=${fresh.id}`);

    const old = await invoke(rawToken);
    await expectRefusal(old, 401, 'invitation_not_found');
  });

  it('names an expired invitation on the error page by its token id, so the page can ask for a new link', async () => {
    const { token, rawToken } = await expiredInvitation();

    // Outside test mode the refusal is the redirect a browser opening the link sees.
    const restoreMode = overrideConfig(appConfig, { mode: 'development' });
    onTestFinished(restoreMode);

    const opened = await invoke(rawToken);
    restoreMode();
    expect(opened.response.status).toBe(302);
    const errorPage = new URL(opened.response.headers.get('location') ?? '');
    expect(`${errorPage.origin}${errorPage.pathname}`).toBe(`${appConfig.frontendUrl}/auth/error`);
    expect(errorPage.searchParams.get('error')).toBe('invitation_expired');
    expect(errorPage.searchParams.get('tokenId')).toBe(token.id);
    expect(errorPage.toString()).not.toContain(rawToken);

    // The page's resend button sends that id.
    const { response } = await resend({ tokenId: errorPage.searchParams.get('tokenId') ?? '' });
    expect(response.status).toBe(204);
    expect(mailer.sendEmails).toHaveBeenCalledTimes(1);
  });

  it('re-sends a pending system invitation with one fresh link', async () => {
    const inviter = await createTestUser('inviter@example.com');
    const token = await createSystemInvitation('newcomer@example.com', inviter.id);

    const { response } = await resend({ tokenId: token.id });
    expect(response.status).toBe(204);

    expect(mailer.sendEmails).toHaveBeenCalledTimes(1);
    const recipient = expect.objectContaining({ email: 'newcomer@example.com' });
    expect(sentEmails()).toEqual([expect.objectContaining({ template: systemInviteEmail, recipient })]);

    const tokens = await invitationTokensOf('newcomer@example.com');
    expect(tokens).toHaveLength(1);
    expect(tokens[0].id).not.toBe(token.id);
    expect(tokens[0]).toMatchObject({ invitationId: null, redeemedAt: null });
    expect(tokens[0].secretHash).toBe(hashToken(emailedRawToken()));
  });

  it('must not re-mint a declined invitation via resend-invitation', async () => {
    const { token, inactiveMembership } = await expiredInvitation();
    await db.update(invitationsTable).set({ status: 'declined', declinedAt: getIsoDate() }).where(eq(invitationsTable.id, inactiveMembership.id));

    const { response } = await resend({ tokenId: token.id });

    expect(response.status).toBe(204);
    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf(invitedEmail)).toEqual([token]);
  });

  it('must not re-mint an accepted or revoked invitation via resend-invitation', async () => {
    const { token, inactiveMembership } = await expiredInvitation();
    // Accepting the invitation or deleting its channel deletes the row, and its tokens with it.
    await db.delete(invitationsTable).where(eq(invitationsTable.id, inactiveMembership.id));
    expect(await invitationTokensOf(invitedEmail)).toHaveLength(0);

    const { response } = await resend({ tokenId: token.id });

    expect(response.status).toBe(204);
    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf(invitedEmail)).toHaveLength(0);
  });

  it("must not email past its tenant's caps via resend-invitation, and emails in its organization's language", async () => {
    const languages: readonly Language[] = appConfig.languageCodes;
    // A non-default language proves the email follows the organization, when the app has more than one language.
    const language = languages.find((code) => code !== appConfig.defaultLanguageCode) ?? appConfig.defaultLanguageCode;
    const organization = await createTestOrganization({ defaultLanguageCode: language });
    const restrictions = defaultRestrictions();
    await db
      .update(tenantsTable)
      .set({ restrictions: { ...restrictions, rateLimits: { ...restrictions.rateLimits, invitationEmailsPerDay: 1 } } })
      .where(eq(tenantsTable.id, organization.tenantId));
    const inviter = await createOrganizationAdminUser('inviter@example.com', organization.id, adminRole, organization.tenantId);
    const first = await createInvitation({ organization, email: invitedEmail, createdBy: inviter.id });
    const second = await createInvitation({ organization, email: 'second-invitee@example.com', createdBy: inviter.id });

    expect((await resend({ tokenId: first.token.id })).response.status).toBe(204);
    expect(sentEmails()).toEqual([expect.objectContaining({ recipient: expect.objectContaining({ email: invitedEmail, lng: language }) })]);

    // The address had its daily email and the tenant its one email: both resends answer like an unknown id.
    const [fresh] = await invitationTokensOf(invitedEmail);
    expect((await resend({ tokenId: fresh.id })).response.status).toBe(204);
    expect((await resend({ tokenId: second.token.id })).response.status).toBe(204);
    expect(mailer.sendEmails).toHaveBeenCalledTimes(1);
    expect(await invitationTokensOf('second-invitee@example.com')).toEqual([second.token]);
  });

  it('must not leave a live link to an invitation answered while it is emailed again', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('org-admin@example.com', organization.id, adminRole, organization.tenantId);
    const { inactiveMembership } = await createInvitation({ organization, email: invitedEmail, createdBy: admin.id });

    // `answer` deletes the row and holds its transaction open until the reminder waits on the row's lock.
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let rowDeleted = () => {};
    const deleted = new Promise<void>((resolve) => {
      rowDeleted = resolve;
    });
    const answer = db.transaction(async (tx) => {
      await tx.delete(invitationsTable).where(eq(invitationsTable.id, inactiveMembership.id));
      rowDeleted();
      await released;
    });
    // A failed wait below must still release the lock, or the open transaction blocks every later file.
    onTestFinished(async () => {
      release();
      await answer.catch(() => undefined);
    });
    await deleted;

    // Inviting the address again still reads the row: `answer` has not committed its delete.
    const reminder = call(inviteMembers, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      query: { channelId: organization.id, channelType: 'organization' },
      body: { emails: [invitedEmail], role: memberRole },
      headers: { ...defaultHeaders, Cookie: await createTestSession(admin) },
    });
    await vi.waitFor(async () => {
      const { rows } = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query ilike 'update "invitations"%'`,
      );
      expect(rows[0].waiting).toBe(1);
    });
    release();
    await answer;

    await expectRefusal(await reminder, 409, 'write_conflict');
    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf(invitedEmail)).toHaveLength(0);
  });

  it('must not re-mint a used system invitation via resend-invitation', async () => {
    const inviter = await createTestUser('inviter@example.com');
    const token = await createSystemInvitation('newcomer@example.com', inviter.id);
    // The invitee signed up and proved the address: the invitation did its job.
    await createTestUser('newcomer@example.com');

    const { response } = await resend({ tokenId: token.id });

    expect(response.status).toBe(204);
    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf('newcomer@example.com')).toEqual([token]);
  });

  it('must not reveal whether an address was invited via resend-invitation', async () => {
    const { token } = await expiredInvitation();
    const { baseApp } = await import('#/routes');
    const resendByEmail = (email: string) =>
      baseApp.request('/auth/resend-invitation', { method: 'POST', headers: defaultHeaders, body: JSON.stringify({ email }) });

    // An address is no key: an invited and an unknown address get the same refusal.
    const invited = await resendByEmail(invitedEmail);
    const unknown = await resendByEmail('stranger@example.com');
    await expectRefusal(invited, 400, 'form.invalid_type');
    await expectRefusal(unknown, 400, 'form.invalid_type');

    // An id that names no invitation also answers 204.
    const { response } = await resend({ tokenId: generateId() });
    expect(response.status).toBe(204);

    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf(invitedEmail)).toEqual([token]);
  });
});

describe('Resend a pending invitation from the pending list', async () => {
  const call = await createAppClient();

  const setup = async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('org-admin@example.com', organization.id, adminRole, organization.tenantId);
    const invitation = await createInvitation({ organization, email: invitedEmail, createdBy: admin.id });
    const headers = { ...defaultHeaders, Cookie: await createTestSession(admin) };
    const path = { tenantId: organization.tenantId, organizationId: organization.id, invitationId: invitation.inactiveMembership.id };
    return { organization, headers, path, ...invitation };
  };

  it('re-sends the invitation with one fresh link', async () => {
    const { headers, path, token } = await setup();

    const { response } = await call(resendInvitation, { path, headers });

    expect(response.status).toBe(204);
    expect(mailer.sendEmails).toHaveBeenCalledTimes(1);
    const tokens = await invitationTokensOf(invitedEmail);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].id).not.toBe(token.id);
    expect(tokens[0].secretHash).toBe(hashToken(emailedRawToken()));
    const [resent] = await db.select().from(invitationsTable).where(eq(invitationsTable.id, path.invitationId));
    expect(resent.emailedAt).not.toBeNull();
  });

  it('gives the address its day back when the resend email fails, so the next resend goes out', async () => {
    const { headers, path } = await setup();
    const emailedAt = async () =>
      (await db.select({ emailedAt: invitationsTable.emailedAt }).from(invitationsTable).where(eq(invitationsTable.id, path.invitationId)))[0]
        .emailedAt;

    failNextEmailSend();
    expect((await call(resendInvitation, { path, headers })).response.status).toBe(204);
    expect(await emailedAt()).toBeNull();

    expect((await call(resendInvitation, { path, headers })).response.status).toBe(204);
    expect(mailer.sendEmails).toHaveBeenCalledTimes(2);
    expect(await emailedAt()).not.toBeNull();
  });

  it('must not re-mint a declined invitation via the pending list', async () => {
    const { headers, path, token, inactiveMembership } = await setup();
    await db.update(invitationsTable).set({ status: 'declined', declinedAt: getIsoDate() }).where(eq(invitationsTable.id, inactiveMembership.id));

    const { response, error } = await call(resendInvitation, { path, headers });

    // A declined invitation is no longer pending: the resend answers 404 like a missing invitation.
    await expectRefusal({ response, error }, 404, 'not_found');
    expect(mailer.sendEmails).not.toHaveBeenCalled();
    expect(await invitationTokensOf(invitedEmail)).toEqual([token]);
  });
});
