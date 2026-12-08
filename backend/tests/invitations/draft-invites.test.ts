import { and, eq } from 'drizzle-orm';
import { acceptInvitation, listInvitations, listMyInvitations, publishOrganization, resendInvitation } from 'sdk';
import { appConfig, hierarchy } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { mailHeldInvitations } from '#/modules/memberships/operations/mail-invitations';
import { organizationsTable } from '#/modules/organization/organization-db';
import { requestsTable } from '#/modules/requests/requests-db';
import { insertRequest } from '#/modules/requests/requests-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { createAccount } from '#/modules/user/operations/create-account';
import { hashToken } from '#/utils/hash-token';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  createOrganizationAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  endRateLimitWindows,
  failNextMailSend,
  mailedLink,
  mailsTo,
} from '../helpers';
import { createAppClient } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';
import { inviteToOrganization } from './helpers';

// Whether an invite left as mail is the observable difference between a held and a dispatched invite.
setTestConfig({ enabledAuthStrategies: ['passkey'], selfRegistration: true });

afterEach(async () => await clearDatabase());

// Unpublished contexts hold invites until publishing calls `mailHeldInvitations`; the hierarchy's `drafts.prepareRoles`
// (admin, for an organization) are invited at once.
describe.skipIf(!hierarchy.canDraft('organization'))('Draft context invite deferral', async () => {
  const call = await createAppClient();

  /** What a publish mails: the organization's held invitations, in its tenant's context. Returns how many went out. */
  const mailHeld = async (organization: Parameters<typeof mailHeldInvitations>[1]['organization'] & { id: string; tenantId: string }) => {
    const tenant = await loadTenant(organization.tenantId);
    if (!tenant) throw new Error(`no tenant ${organization.tenantId}`);
    const ctx = { var: { db, tenantId: tenant.id, tenant } };
    return (await mailHeldInvitations(ctx, { channelIds: [organization.id], organization })).length;
  };
  /** A language other than the app's default, where the app has one. */
  const otherLanguage = appConfig.languageCodes.find((language) => language !== appConfig.defaultLanguageCode);

  const createDraftOrgWorld = async () => {
    const organization = await createTestOrganization({ publishedAt: null });
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    return { organization, admin, sessionCookie };
  };

  const publish = (organization: { id: string; tenantId: string }, sessionCookie: string) =>
    call(publishOrganization, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });

  const getInactiveRows = async (channelId: string) => await db.select().from(invitationsTable).where(eq(invitationsTable.channelId, channelId));

  /** The link tokens of an invitation: one while it goes by link, none once an account answers it in-app. */
  const linksOf = (invitationId: string) => db.select().from(tokensTable).where(eq(tokensTable.invitationId, invitationId));

  it('defers member invites against a draft context (row created, no dispatch, no membership)', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();

    const { response } = await inviteToOrganization(organization, ['new-member@example.com'], memberRole, sessionCookie);
    expect(response.status).toBe(200);

    const [row] = await getInactiveRows(organization.id);
    expect(row).toBeDefined();
    expect(row.role).toBe(memberRole);
    expect(await linksOf(row.id)).toHaveLength(0); // the publish mints the link it mails
    expect(row.status).toBe('held'); // and email dispatch was held
    expect(row.mailedAt).toBeNull();
    expect(mailer.sendEmails).not.toHaveBeenCalled();

    const memberships = await db.select().from(membershipsTable).where(eq(membershipsTable.channelId, organization.id));
    expect(memberships).toHaveLength(1); // only the inviting admin
  });

  it('keeps prepare roles live: admin invites dispatch on a draft context', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();

    const { response } = await inviteToOrganization(organization, ['co-admin@example.com'], adminRole, sessionCookie);
    expect(response.status).toBe(200);

    const [row] = await getInactiveRows(organization.id);
    expect(row).toBeDefined();
    expect(row.role).toBe('admin');
    expect(row.status).toBe('pending'); // a prepare role is never held
    expect(row.mailedAt).not.toBeNull();
    expect(mailer.sendEmails).toHaveBeenCalledOnce();
  });

  it('lists a prepare-role invitation to an account while the context is a draft, so the emailed invitee can answer it', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const coAdmin = await createTestUser('co-admin@example.com');

    await inviteToOrganization(organization, [coAdmin.email], adminRole, sessionCookie);

    const { data } = await call(listMyInvitations, { headers: { ...defaultHeaders, Cookie: await createTestSession(coAdmin) } });
    expect((data as { results: unknown[] }).results).toHaveLength(1);
  });

  it('refuses a member who publishes, leaving the draft and its held invitations as they were', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['held@example.com'], memberRole, sessionCookie);
    const member = await createOrganizationAdminUser('member@example.com', organization.id, memberRole, organization.tenantId);

    const { response } = await publish(organization, await createTestSession(member));
    expect(response.status).toBe(403);

    const [stored] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, organization.id));
    expect(stored.publishedAt).toBeNull();
    expect(mailsTo('held@example.com')).toHaveLength(0);
  });

  it('hides deferred invites from the invitee until the organization is published', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const invitee = await createTestUser('invitee@example.com');

    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);

    const inviteeCookie = await createTestSession(invitee);
    const myInvitations = () => call(listMyInvitations, { headers: { ...defaultHeaders, Cookie: inviteeCookie } });

    const before = await myInvitations();
    expect(before.response.status).toBe(200);
    expect((before.data as { results: unknown[] }).results).toHaveLength(0);

    const { data: published } = await publish(organization, sessionCookie);
    expect(published).toMatchObject({ invitationCount: 1, organization: { id: organization.id, publishedAt: expect.any(String) } });

    const after = await myInvitations();
    expect((after.data as { results: unknown[] }).results).toHaveLength(1);
  });

  it('keeps a held invitation held when it is resent, and sends it at the publish', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['held@example.com'], memberRole, sessionCookie);
    const [held] = await getInactiveRows(organization.id);

    const { response } = await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: held.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    expect(response.status).toBe(204);
    expect(mailsTo('held@example.com')).toHaveLength(0);

    const { data } = await publish(organization, sessionCookie);
    expect(data).toMatchObject({ invitationCount: 1 });
    expect(mailsTo('held@example.com')).toHaveLength(1);
  });

  it("names the inviter in a held invitation's mail, whoever publishes", async () => {
    const { organization, admin, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['held@example.com'], memberRole, sessionCookie);
    const publisher = await createOrganizationAdminUser('publisher@example.com', organization.id, adminRole, organization.tenantId);

    await publish(organization, await createTestSession(publisher));

    const [mail] = mailsTo('held@example.com');
    expect(mail.statics.senderName).toBe(admin.name);
  });

  it('lapses a held invitation whose sender lost the role before the publish: the publisher vouches for none', async () => {
    const { organization, admin, sessionCookie } = await createDraftOrgWorld();
    const invitee = await createTestUser('held-invitee@example.com');
    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    const [held] = await getInactiveRows(organization.id);
    const publisher = await createOrganizationAdminUser('publisher@example.com', organization.id, adminRole, organization.tenantId);
    await db
      .update(membershipsTable)
      .set({ role: memberRole })
      .where(and(eq(membershipsTable.userId, admin.id), eq(membershipsTable.channelId, organization.id)));

    expect((await publish(organization, await createTestSession(publisher))).response.status).toBe(200);
    const accepted = await call(acceptInvitation, {
      path: { invitationId: held.id },
      headers: { ...defaultHeaders, Cookie: await createTestSession(invitee) },
    });

    expect(accepted.response.status).toBe(404);
    expect(await db.select().from(membershipsTable).where(eq(membershipsTable.userId, invitee.id))).toEqual([]);
    expect(await getInactiveRows(organization.id)).toEqual([]);
  });

  it.skipIf(!otherLanguage)("mails a held invitation in the organization's language at the publish", async () => {
    const organization = await createTestOrganization({ publishedAt: null, defaultLanguageCode: otherLanguage });
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    await inviteToOrganization(organization, ['held@example.com'], memberRole, sessionCookie);

    await publish(organization, sessionCookie);

    expect(mailsTo('held@example.com').map(({ recipient }) => recipient.lng)).toEqual([otherLanguage]);
  });

  it("dispatch mints a held invitation's first link, stamps mailedAt and the waitlist request, and sends it once", async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await insertRequest({ var: { db } }, { email: 'deferred@example.com', kind: 'waitlist' });
    const waitlistInvitedAt = async () => (await db.select().from(requestsTable).where(eq(requestsTable.email, 'deferred@example.com')))[0].mailedAt;

    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);
    const [beforeRow] = await getInactiveRows(organization.id);
    expect(beforeRow.mailedAt).toBeNull();
    expect(await waitlistInvitedAt()).toBeNull();

    const first = await mailHeld(organization);
    expect(first).toBe(1);

    const [afterRow] = await getInactiveRows(organization.id);
    expect(afterRow).toMatchObject({ status: 'pending', mailedAt: expect.any(String) });
    expect(await waitlistInvitedAt()).not.toBeNull();
    const [link, ...more] = await linksOf(afterRow.id);
    expect(more).toEqual([]);
    expect(link.secretHash).toBe(hashToken(mailedLink('inviteLink').token));

    // Second dispatch: the release moved the invitation to pending, so no re-send and no token churn
    const second = await mailHeld(organization);
    expect(second).toBe(0);
    const [afterSecond] = await getInactiveRows(organization.id);
    expect(afterSecond.mailedAt).toBe(afterRow.mailedAt);
    expect((await linksOf(afterSecond.id)).map(({ id }) => id)).toEqual([link.id]);
  });

  it('leaves a held invitation pending and unmailed when its dispatch mail fails, for a resend to send', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);

    failNextMailSend();
    expect(await mailHeld(organization)).toBe(0);
    const [failed] = await getInactiveRows(organization.id);
    expect(failed).toMatchObject({ status: 'pending', mailedAt: null });

    // The release is the claim: a second dispatch finds nothing held, and the resend button sends it.
    expect(await mailHeld(organization)).toBe(0);
    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: failed.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const [link, ...more] = await linksOf(failed.id);
    expect(more).toEqual([]);
    expect(link.secretHash).toBe(hashToken(mailedLink('inviteLink').token));
  });

  it('dispatches the held invitations alone: one mailed when it was made keeps its link', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();

    // The most privileged role is mailed on a draft; the member invitation is held.
    await inviteToOrganization(organization, ['co-admin@example.com'], adminRole, sessionCookie);
    await inviteToOrganization(organization, ['held@example.com'], memberRole, sessionCookie);
    const mailed = (await getInactiveRows(organization.id)).find((row) => row.email === 'co-admin@example.com')!;
    const [mailedLink] = await linksOf(mailed.id);

    const dispatched = await mailHeld(organization);
    expect(dispatched).toBe(1);
    expect(mailsTo('co-admin@example.com')).toHaveLength(1);
    expect(mailsTo('held@example.com')).toHaveLength(1);
    expect((await linksOf(mailed.id)).map((link) => link.id)).toEqual([mailedLink.id]);
  });

  it('dispatches nothing for a published context whose invitations were mailed when they were made', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    await inviteToOrganization(organization, ['mailed@example.com'], memberRole, await createTestSession(admin));
    const [mailed] = await getInactiveRows(organization.id);
    const [mailedLink] = await linksOf(mailed.id);

    // A publish flow that runs again hands over a context it published before.
    const dispatched = await mailHeld(organization);
    expect(dispatched).toBe(0);
    expect(mailsTo('mailed@example.com')).toHaveLength(1);
    expect((await linksOf(mailed.id)).map((link) => link.id)).toEqual([mailedLink.id]);
  });

  it('lists a dispatched invite once: resending its link retires the old one', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);
    const [held] = await getInactiveRows(organization.id);

    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    await mailHeld(organization);
    const [dispatchedLink] = await linksOf(held.id);

    await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: held.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const links = await linksOf(held.id);
    expect(links).toHaveLength(1);
    expect(links[0].id).not.toBe(dispatchedLink.id);

    const { data } = await call(listInvitations, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      query: { channelId: organization.id, channelType: 'organization' },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const listed = (data as { results: { id: string; email: string }[] }).results;
    expect(listed.filter((item) => item.id === held.id)).toEqual([expect.objectContaining({ email: 'deferred@example.com' })]);
  });

  it('sends a pending invitation again when its address is added again a day later', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    const invitee = await createTestUser('pending@example.com');

    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [initial] = await getInactiveRows(organization.id);
    await db.update(invitationsTable).set({ mailedAt: dayAgo }).where(eq(invitationsTable.id, initial.id));
    await endRateLimitWindows('invitationMailAddress');

    // Re-adding the address is as deliberate as the resend button, so the email goes out again.
    const { data } = await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    expect(data).toMatchObject({ outcomes: [{ email: invitee.email, outcome: 'resend', invitedAt: initial.createdAt }] });
    expect(mailsTo(invitee.email)).toHaveLength(2);
    const [reminded] = await getInactiveRows(organization.id);
    expect(reminded.mailedAt).not.toBe(dayAgo);
  });

  it('reminds a pending invitation to a new address with a fresh link that retires the one mailed before', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    const newcomer = 'newcomer@example.com';

    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);
    const [initial] = await getInactiveRows(organization.id);
    const [initialLink] = await linksOf(initial.id);

    await endRateLimitWindows('invitationMailAddress');
    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);
    const links = await linksOf(initial.id);
    expect(links).toHaveLength(1);
    expect(links[0].id).not.toBe(initialLink.id);
    expect(links[0].secretHash).toBe(hashToken(mailedLink('inviteLink').token));
  });

  it('dispatches a held invite to an invitee who signed up meanwhile as one to an account, minting no link', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const newcomer = 'newcomer@example.com';
    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);

    // The invitee signs up before the context is published: the proven inbox binds the held invitation and ends its link.
    const account = await createAccount(
      { var: { db } },
      { newUser: { email: newcomer, name: 'New Comer', slug: 'newcomer', givenName: 'New', familyName: 'Comer' }, via: 'magic' },
    );
    const [bound] = await getInactiveRows(organization.id);
    expect(bound.userId).toBe(account.id);
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, newcomer))).toHaveLength(0);

    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    const dispatched = await mailHeld(organization);
    expect(dispatched).toBe(1);

    // An account answers in-app: the mail links the channel's page, and no token is minted for it.
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, newcomer))).toHaveLength(0);
    const [mail] = mailsTo(newcomer);
    expect(mail.recipient).toHaveProperty('memberInviteLink');
    expect(mail.recipient).not.toHaveProperty('inviteLink');
  });
});
