// review:unreviewed

import { and, eq } from 'drizzle-orm';
import { acceptInvitation, listInvitations, listMyInvitations, publishOrganization, resendInvitation } from 'sdk';
import { appConfig, hierarchy } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';
import { baseDb as db } from '#/db/db';
import { mailer } from '#/lib/mailer';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { emailDraftInvitations } from '#/modules/memberships/operations/email-invitations';
import { organizationsTable } from '#/modules/organization/organization-db';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { insertSubmission } from '#/modules/submissions/submissions-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { createAccount } from '#/modules/user/operations/create-account';
import { hashToken } from '#/utils/hash-token';
import { nameInEmail } from '../../emails/shared-texts';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import {
  createOrganizationAdminUser,
  createTestOrganization,
  createTestSession,
  createTestUser,
  emailedLink,
  emailsTo,
  endRateLimitWindows,
  failNextEmailSend,
} from '../helpers';
import { createAppClient, dataOf } from '../test-client';
import { clearDatabase, setTestConfig } from '../test-utils';
import { inviteToOrganization } from './helpers';

setTestConfig({ enabledAuthMethods: ['passkey'], selfRegistration: true });

afterEach(async () => await clearDatabase());

// A draft holds invites until publishing calls `emailDraftInvitations`; invites of `drafts.prepareRoles` go out at once.
describe.skipIf(!hierarchy.canDraft('organization'))('Draft context invite deferral', async () => {
  const call = await createAppClient();

  const emailDrafts = async (organization: Parameters<typeof emailDraftInvitations>[1]['organization'] & { id: string; tenantId: string }) => {
    const tenant = await loadTenant(organization.tenantId);
    if (!tenant) throw new Error(`no tenant ${organization.tenantId}`);
    const ctx = { var: { db, tenantId: tenant.id, tenant } };
    return (await emailDraftInvitations(ctx, { channelIds: [organization.id], organization })).length;
  };
  const otherLanguage = appConfig.languageCodes.find((language) => language !== appConfig.defaultLanguageCode);

  const createDraftOrgWorld = async () => {
    const organization = await createTestOrganization({ publishedAt: null });
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin, { steppedUpVia: 'email' });
    return { organization, admin, sessionCookie };
  };

  const publish = (organization: { id: string; tenantId: string }, sessionCookie: string) =>
    call(publishOrganization, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });

  const getInactiveRows = async (channelId: string) => await db.select().from(invitationsTable).where(eq(invitationsTable.channelId, channelId));

  /** One link token while the invitation goes by link, none once an account answers it in-app. */
  const linksOf = (invitationId: string) => db.select().from(tokensTable).where(eq(tokensTable.invitationId, invitationId));

  it('defers member invites against a draft context (row created, no dispatch, no membership)', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();

    const { response } = await inviteToOrganization(organization, ['new-member@example.com'], memberRole, sessionCookie);
    expect(response.status).toBe(200);

    const [row] = await getInactiveRows(organization.id);
    expect(row).toBeDefined();
    expect(row.role).toBe(memberRole);
    expect(await linksOf(row.id)).toHaveLength(0); // the publish mints the link it emails
    expect(row.status).toBe('draft');
    expect(row.emailedAt).toBeNull();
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
    expect(row.status).toBe('pending'); // a prepare role is never a draft
    expect(row.emailedAt).not.toBeNull();
    expect(mailer.sendEmails).toHaveBeenCalledOnce();
  });

  it('lists a prepare-role invitation to an account while the context is a draft, so the emailed invitee can answer it', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const coAdmin = await createTestUser('co-admin@example.com');

    await inviteToOrganization(organization, [coAdmin.email], adminRole, sessionCookie);

    const data = dataOf(await call(listMyInvitations, { headers: { ...defaultHeaders, Cookie: await createTestSession(coAdmin) } }));
    expect(data.results).toHaveLength(1);
  });

  it('refuses a member who publishes, leaving the draft and its draft invitations as they were', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['draft@example.com'], memberRole, sessionCookie);
    const member = await createOrganizationAdminUser('member@example.com', organization.id, memberRole, organization.tenantId);

    const { response } = await publish(organization, await createTestSession(member));
    expect(response.status).toBe(403);

    const [stored] = await db.select().from(organizationsTable).where(eq(organizationsTable.id, organization.id));
    expect(stored.publishedAt).toBeNull();
    expect(emailsTo('draft@example.com')).toHaveLength(0);
  });

  it('hides deferred invites from the invitee until the organization is published', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const invitee = await createTestUser('invitee@example.com');

    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);

    const inviteeCookie = await createTestSession(invitee);
    const myInvitations = () => call(listMyInvitations, { headers: { ...defaultHeaders, Cookie: inviteeCookie } });

    const before = await myInvitations();
    expect(before.response.status).toBe(200);
    expect(dataOf(before).results).toHaveLength(0);

    const { data: published } = await publish(organization, sessionCookie);
    expect(published).toMatchObject({ invitationCount: 1, organization: { id: organization.id, publishedAt: expect.any(String) } });

    const after = await myInvitations();
    expect(dataOf(after).results).toHaveLength(1);
  });

  it('keeps a draft invitation a draft when it is resent, and sends it at the publish', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['draft@example.com'], memberRole, sessionCookie);
    const [draftRow] = await getInactiveRows(organization.id);

    const { response } = await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: draftRow.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    expect(response.status).toBe(204);
    expect(emailsTo('draft@example.com')).toHaveLength(0);

    const { data } = await publish(organization, sessionCookie);
    expect(data).toMatchObject({ invitationCount: 1 });
    expect(emailsTo('draft@example.com')).toHaveLength(1);
  });

  it("names the inviter in a draft invitation's email, whoever publishes", async () => {
    const { organization, admin, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['draft@example.com'], memberRole, sessionCookie);
    const publisher = await createOrganizationAdminUser('publisher@example.com', organization.id, adminRole, organization.tenantId);

    await publish(organization, await createTestSession(publisher));

    const [email] = emailsTo('draft@example.com');
    expect(email.statics.senderName).toBe(nameInEmail(admin.name));
  });

  it('lapses a draft invitation whose sender lost the role before the publish: the publisher vouches for none', async () => {
    const { organization, admin, sessionCookie } = await createDraftOrgWorld();
    const invitee = await createTestUser('draft-invitee@example.com');
    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    const [draftRow] = await getInactiveRows(organization.id);
    const publisher = await createOrganizationAdminUser('publisher@example.com', organization.id, adminRole, organization.tenantId);
    await db
      .update(membershipsTable)
      .set({ role: memberRole })
      .where(and(eq(membershipsTable.userId, admin.id), eq(membershipsTable.channelId, organization.id)));

    expect((await publish(organization, await createTestSession(publisher))).response.status).toBe(200);
    const accepted = await call(acceptInvitation, {
      path: { invitationId: draftRow.id },
      headers: { ...defaultHeaders, Cookie: await createTestSession(invitee) },
    });

    expect(accepted.response.status).toBe(404);
    expect(await db.select().from(membershipsTable).where(eq(membershipsTable.userId, invitee.id))).toEqual([]);
    expect(await getInactiveRows(organization.id)).toEqual([]);
  });

  it.skipIf(!otherLanguage)("emails a draft invitation in the organization's language at the publish", async () => {
    const organization = await createTestOrganization({ publishedAt: null, defaultLanguageCode: otherLanguage });
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    await inviteToOrganization(organization, ['draft@example.com'], memberRole, sessionCookie);

    await publish(organization, sessionCookie);

    expect(emailsTo('draft@example.com').map(({ recipient }) => recipient.lng)).toEqual([otherLanguage]);
  });

  it("dispatch mints a draft invitation's first link, stamps emailedAt and the waitlist submission, and sends it once", async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await insertSubmission({ var: { db } }, { email: 'deferred@example.com', kind: 'waitlist' });
    const waitlistInvitedAt = async () =>
      (await db.select().from(submissionsTable).where(eq(submissionsTable.email, 'deferred@example.com')))[0].emailedAt;

    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);
    const [beforeRow] = await getInactiveRows(organization.id);
    expect(beforeRow.emailedAt).toBeNull();
    expect(await waitlistInvitedAt()).toBeNull();

    const first = await emailDrafts(organization);
    expect(first).toBe(1);

    const [afterRow] = await getInactiveRows(organization.id);
    expect(afterRow).toMatchObject({ status: 'pending', emailedAt: expect.any(String) });
    expect(await waitlistInvitedAt()).not.toBeNull();
    const [link, ...more] = await linksOf(afterRow.id);
    expect(more).toEqual([]);
    expect(link.secretHash).toBe(hashToken(emailedLink('inviteLink').token));

    // The first dispatch moved the invitation to pending: no re-send and no new token.
    const second = await emailDrafts(organization);
    expect(second).toBe(0);
    const [afterSecond] = await getInactiveRows(organization.id);
    expect(afterSecond.emailedAt).toBe(afterRow.emailedAt);
    expect((await linksOf(afterSecond.id)).map(({ id }) => id)).toEqual([link.id]);
  });

  it('leaves a draft invitation pending and unsent when its dispatch email fails, for a resend to send', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);

    failNextEmailSend();
    expect(await emailDrafts(organization)).toBe(0);
    const [failed] = await getInactiveRows(organization.id);
    expect(failed).toMatchObject({ status: 'pending', emailedAt: null });

    // The move to pending is the claim: a second dispatch finds no draft left.
    expect(await emailDrafts(organization)).toBe(0);
    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: failed.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const [link, ...more] = await linksOf(failed.id);
    expect(more).toEqual([]);
    expect(link.secretHash).toBe(hashToken(emailedLink('inviteLink').token));
  });

  it('dispatches the draft invitations alone: one emailed when it was made keeps its link', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();

    // The most privileged role's invitation is emailed on a draft; the member invitation is a draft.
    await inviteToOrganization(organization, ['co-admin@example.com'], adminRole, sessionCookie);
    await inviteToOrganization(organization, ['draft@example.com'], memberRole, sessionCookie);
    const emailed = (await getInactiveRows(organization.id)).find((row) => row.email === 'co-admin@example.com')!;
    const [emailedLink] = await linksOf(emailed.id);

    const dispatched = await emailDrafts(organization);
    expect(dispatched).toBe(1);
    expect(emailsTo('co-admin@example.com')).toHaveLength(1);
    expect(emailsTo('draft@example.com')).toHaveLength(1);
    expect((await linksOf(emailed.id)).map((link) => link.id)).toEqual([emailedLink.id]);
  });

  it('dispatches nothing for a published context whose invitations were emailed when they were made', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    await inviteToOrganization(organization, ['emailed@example.com'], memberRole, await createTestSession(admin));
    const [emailed] = await getInactiveRows(organization.id);
    const [emailedLink] = await linksOf(emailed.id);

    // A publish flow that runs again dispatches for a context already published.
    const dispatched = await emailDrafts(organization);
    expect(dispatched).toBe(0);
    expect(emailsTo('emailed@example.com')).toHaveLength(1);
    expect((await linksOf(emailed.id)).map((link) => link.id)).toEqual([emailedLink.id]);
  });

  it('lists a dispatched invite once: resending its link retires the old one', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    await inviteToOrganization(organization, ['deferred@example.com'], memberRole, sessionCookie);
    const [draftRow] = await getInactiveRows(organization.id);

    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    await emailDrafts(organization);
    const [dispatchedLink] = await linksOf(draftRow.id);

    await call(resendInvitation, {
      path: { tenantId: organization.tenantId, organizationId: organization.id, invitationId: draftRow.id },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const links = await linksOf(draftRow.id);
    expect(links).toHaveLength(1);
    expect(links[0].id).not.toBe(dispatchedLink.id);

    const answer = await call(listInvitations, {
      path: { tenantId: organization.tenantId, organizationId: organization.id },
      query: { channelId: organization.id, channelType: 'organization' },
      headers: { ...defaultHeaders, Cookie: sessionCookie },
    });
    const listed = dataOf(answer).results;
    expect(listed.filter((item) => item.id === draftRow.id)).toEqual([expect.objectContaining({ email: 'deferred@example.com' })]);
  });

  it('sends a pending invitation again when its address is added again a day later', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    const invitee = await createTestUser('pending@example.com');

    await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [initial] = await getInactiveRows(organization.id);
    await db.update(invitationsTable).set({ emailedAt: dayAgo }).where(eq(invitationsTable.id, initial.id));
    await endRateLimitWindows('invitationEmailAddress');

    // Re-adding the address is as deliberate as a resend: the email goes out again.
    const { data } = await inviteToOrganization(organization, [invitee.email], memberRole, sessionCookie);
    expect(data).toMatchObject({ outcomes: [{ email: invitee.email, outcome: 'resend', invitedAt: initial.createdAt }] });
    expect(emailsTo(invitee.email)).toHaveLength(2);
    const [reminded] = await getInactiveRows(organization.id);
    expect(reminded.emailedAt).not.toBe(dayAgo);
  });

  it('reminds a pending invitation to a new address with a fresh link that retires the one emailed before', async () => {
    const organization = await createTestOrganization();
    const admin = await createOrganizationAdminUser('admin@example.com', organization.id, adminRole, organization.tenantId);
    const sessionCookie = await createTestSession(admin);
    const newcomer = 'newcomer@example.com';

    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);
    const [initial] = await getInactiveRows(organization.id);
    const [initialLink] = await linksOf(initial.id);

    await endRateLimitWindows('invitationEmailAddress');
    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);
    const links = await linksOf(initial.id);
    expect(links).toHaveLength(1);
    expect(links[0].id).not.toBe(initialLink.id);
    expect(links[0].secretHash).toBe(hashToken(emailedLink('inviteLink').token));
  });

  it('dispatches a draft invite to an invitee who signed up meanwhile as one to an account, minting no link', async () => {
    const { organization, sessionCookie } = await createDraftOrgWorld();
    const newcomer = 'newcomer@example.com';
    await inviteToOrganization(organization, [newcomer], memberRole, sessionCookie);

    const account = await createAccount(
      { var: { db } },
      { newUser: { email: newcomer, name: 'New Comer', slug: 'newcomer', givenName: 'New', familyName: 'Comer' }, via: 'magic' },
    );
    const [bound] = await getInactiveRows(organization.id);
    expect(bound.userId).toBe(account.id);
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, newcomer))).toHaveLength(0);

    await db.update(organizationsTable).set({ publishedAt: new Date().toISOString() }).where(eq(organizationsTable.id, organization.id));
    const dispatched = await emailDrafts(organization);
    expect(dispatched).toBe(1);

    // An account answers in-app: the email links the channel's page.
    expect(await db.select().from(tokensTable).where(eq(tokensTable.email, newcomer))).toHaveLength(0);
    const [email] = emailsTo(newcomer);
    expect(email.recipient).toHaveProperty('memberInviteLink');
    expect(email.recipient).not.toHaveProperty('inviteLink');
  });
});
