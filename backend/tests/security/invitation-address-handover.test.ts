// review:unreviewed

import { eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { acceptInvitationToken, confirmInvitationAddress, getMe, openLinkToken, sendMagicLink } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { emailsTable } from '#/modules/user/emails-db';
import { defaultHeaders } from '../fixtures';
import { CookieJar, createTestOrganization, createTestSession, createTestUser, emailedLink, expectRejection, openHeldLink } from '../helpers';
import { createInvitation } from '../invitations/helpers';
import { createAppClient } from '../test-client';
import { setTestConfig } from '../test-utils';
import { clearSecurityTestData } from './helpers';

setTestConfig({ enabledAuthMethods: ['magic', 'passkey'], selfRegistration: true });

/** A victim who accepts an invitation to an attacker's address gives the attacker no way into the victim's account. */
describe('invitation address handover', async () => {
  const call = await createAppClient();

  afterEach(async () => await clearSecurityTestData());

  const address = (label: string) => `${label}-${nanoid(6)}@security-test.com`.toLowerCase();

  it('must not sign in to the accepting account through a magic link to the invited address', async () => {
    const planted = address('planted');
    const organization = await createTestOrganization();
    const { rawToken } = await createInvitation({ organization, email: planted });

    const victim = await createTestUser(address('victim'));
    const victimBrowser = new CookieJar([await createTestSession(victim)]);
    const asVictim = () => ({ headers: { ...defaultHeaders, Cookie: victimBrowser.header() } });
    const openInvitation = (token: string) => openHeldLink('invitation', token, victimBrowser);

    await openInvitation(rawToken);
    await expectRejection(await call(acceptInvitationToken, asVictim()), 403, 'invitation_address_unproven');
    expect((await call(confirmInvitationAddress, asVictim())).response.status).toBe(204);

    await openInvitation(emailedLink('confirmUrl').token);
    expect((await call(acceptInvitationToken, asVictim())).response.status).toBe(200);
    expect(await db.select().from(membershipsTable).where(eq(membershipsTable.userId, victim.id))).toHaveLength(1);
    expect(await db.select().from(emailsTable).where(eq(emailsTable.email, planted))).toEqual([]);

    // A magic link to the planted address identifies no user: opening it signs up a new account.
    const attackerBrowser = new CookieJar();
    const asked = await call(sendMagicLink, { body: { email: planted }, headers: defaultHeaders });
    expect(asked.response.status).toBe(204);
    attackerBrowser.absorb(asked.response);
    const { token } = await vi.waitFor(() => emailedLink('magicLinkUrl'));
    const opened = await call(openLinkToken, { path: { kind: 'magic', token }, headers: { ...defaultHeaders, Cookie: attackerBrowser.header() } });
    attackerBrowser.absorb(opened.response);

    const me = await call(getMe, { headers: { ...defaultHeaders, Cookie: attackerBrowser.header() } });
    expect(me.data).toMatchObject({ user: { email: planted } });
    expect(me.data).not.toMatchObject({ user: { id: victim.id } });
  });
});
