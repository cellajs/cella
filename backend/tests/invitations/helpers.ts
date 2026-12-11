// review status:unreviewed

import { inviteMembers, listMembers } from 'sdk';
import type { EntityRole } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { baseDb as db } from '#/db/db';
import { mockPastIsoDate } from '#/mocks';
import { tokenPolicies } from '#/modules/auth/core/tokens/token-policies';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { isoDateIn } from '#/utils/iso-date';
import { adminRole, defaultHeaders, memberRole } from '../fixtures';
import { authCookie, createOrganizationAdminUser, insertTestToken } from '../helpers';
import { createAppClient } from '../test-client';

interface CreateInvitationOpts {
  organization: { id: string; tenantId: string };
  email: string;
  /** The sender, whose role an accept checks again; defaults to a new admin of the organization. */
  createdBy?: string;
  role?: EntityRole;
  /** The user the invitation and its token are for; null for an address without an account. */
  userId?: string | null;
  /** `fresh` = the emailed link is unopened; `invoked` = it was opened and the browser holds the single-use cookie. */
  token?: 'fresh' | 'invoked';
}

/** One membership invitation with its token, in the state a test needs. */
export async function createInvitation({
  organization,
  email,
  createdBy,
  role = memberRole,
  userId = null,
  token: tokenState = 'fresh',
}: CreateInvitationOpts) {
  const invitationId = generateId();
  const tokenId = generateId();
  const rawSingleUseToken = nanoid(40);
  const sender =
    createdBy ??
    (await createOrganizationAdminUser(`inviter-${nanoid(6).toLowerCase()}@example.com`, organization.id, adminRole, organization.tenantId)).id;

  const [inactiveMembership] = await db
    .insert(invitationsTable)
    .values({
      id: invitationId,
      email,
      userId,
      channelId: organization.id,
      organizationId: organization.id,
      tenantId: organization.tenantId,
      channelType: 'organization' as const,
      role,
      createdBy: sender,
      createdAt: mockPastIsoDate(),
    })
    .returning();

  const { raw: rawToken, row: token } = await insertTestToken(
    'invitation',
    { id: userId, email },
    {
      id: tokenId,
      createdBy: sender,
      invitationId,
      createdAt: mockPastIsoDate(),
      // Opening the link swaps the week-long lifetime for the single-use window.
      ...(tokenState === 'invoked'
        ? { openedWith: rawSingleUseToken, expiresAt: isoDateIn(tokenPolicies.invitation.singleUseWindow) }
        : { expiresInMs: 7 * 24 * 60 * 60 * 1000 }),
    },
  );

  /** Cookie header value for the single-use token; only meaningful for an invoked token. */
  const invitationCookie = authCookie('invitation', rawSingleUseToken);

  return { inactiveMembership, token, rawToken, rawSingleUseToken, invitationCookie };
}

/** Invites `emails` to the organization with `role`, from the browser holding `cookie`. */
export async function inviteToOrganization(organization: { id: string; tenantId: string }, emails: string[], role: EntityRole, cookie: string) {
  const call = await createAppClient();
  return call(inviteMembers, {
    path: { tenantId: organization.tenantId, organizationId: organization.id },
    query: { channelId: organization.id, channelType: 'organization' },
    body: { emails, role },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
}

/** Lists the organization's members with `cookie`; the tenant guard refuses a user who is only invited. */
export async function readMembersAs(organization: { id: string; tenantId: string }, cookie: string) {
  const call = await createAppClient();
  return call(listMembers, {
    path: { tenantId: organization.tenantId, organizationId: organization.id },
    query: { channelId: organization.id, channelType: 'organization' },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
}
