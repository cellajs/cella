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
  /** The sender, whom an accept asks again; without one, an admin of the organization made for it. */
  createdBy?: string;
  role?: EntityRole;
  /** Bind the invitation and its token to a user. Omitted = the shape sent to an address without an account. */
  boundTo?: string | null;
  /** `fresh` = the emailed link is unopened; `invoked` = it was opened and the browser holds the single-use cookie. */
  token?: 'fresh' | 'invoked';
}

/** One membership invitation with its token, in the state a test needs. */
export async function createInvitation({
  organization,
  email,
  createdBy,
  role = memberRole,
  boundTo = null,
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
      userId: boundTo,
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
    { id: boundTo, email },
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

/** Invites `emails` to the organization as `role`, as the browser holding `cookie` asks. */
export async function inviteToOrganization(organization: { id: string; tenantId: string }, emails: string[], role: EntityRole, cookie: string) {
  const call = await createAppClient();
  return call(inviteMembers, {
    path: { tenantId: organization.tenantId, organizationId: organization.id },
    query: { channelId: organization.id, channelType: 'organization' },
    body: { emails, role },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
}

/**
 * The organization's members, as the browser holding `cookie` asks for them. A user who is invited only holds no
 * membership in the tenant yet, so the tenant guard refuses them.
 */
export async function readMembersAs(organization: { id: string; tenantId: string }, cookie: string) {
  const call = await createAppClient();
  return call(listMembers, {
    path: { tenantId: organization.tenantId, organizationId: organization.id },
    query: { channelId: organization.id, channelType: 'organization' },
    headers: { ...defaultHeaders, Cookie: cookie },
  });
}
