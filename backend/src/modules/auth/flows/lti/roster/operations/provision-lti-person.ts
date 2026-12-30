// review:unreviewed

import { type ChannelEntityType, hierarchy, type RestrictionCap } from 'shared';
import type { DbContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import type { LtiRoleFacts } from '#/lib/lti-context';
import { ltiContextRole } from '#/lti.app';
import { type LtiContextMembership, recordLtiContextMemberships } from '#/modules/auth/flows/lti/lti-contexts-queries';
import {
  createLtiAccount,
  type LtiPerson,
  ltiKeptEmail,
  ltiKeptPerson,
  updateLtiAccountName,
} from '#/modules/auth/flows/lti/roster/operations/create-lti-account';
import type { LtiConnection } from '#/modules/connections/connections-db';
import type { MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import { findMembershipsByUserIdsAndChannel, updateMembershipRole } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findIdentityBySubject, lockIdentityKey, updateIdentity } from '#/modules/user/identities-queries';
import { log } from '#/utils/logger';

/** A person's organization membership. */
type Seat = Pick<MembershipModel, 'id' | 'role'>;

interface LtiPersonOpts {
  connection: LtiConnection;
  organization: OrganizationModel;
  person: LtiPerson;
}

const identityKeyOf = ({ connection, person }: Pick<LtiPersonOpts, 'connection' | 'person'>) =>
  ({ kind: 'lti', organizationId: connection.organizationId, provider: connection.issuer, subject: person.sub }) as const;

/** How a person is provisioned: a launch signs them in, a member import writes as the connection's service account. */
export type LtiProvisioning = { via: 'launch'; signedInAt: string } | { via: 'import'; by: ActorId };

/** Who writes what a provisioning changes: the person for a launch, the service account for an import. */
const writerOf = (provisioning: LtiProvisioning, userId: UserId): ActorId => (provisioning.via === 'import' ? provisioning.by : userId);

const signedInAtOf = (provisioning: LtiProvisioning) => (provisioning.via === 'launch' ? provisioning.signedInAt : undefined);

interface ProvisionLtiPersonOpts extends LtiPersonOpts {
  /** The tenant's member limit (`restrictions.quotas.user`). */
  memberQuota: RestrictionCap;
  provisioning: LtiProvisioning;
}

/**
 * Finds or creates the account for an LTI person by their `lti` identity.
 * @returns The account and its seat; undefined when the person needs a seat and none is left, with nothing written.
 */
export async function provisionLtiPerson(
  ctx: DbContext,
  { connection, organization, memberQuota, person, provisioning }: ProvisionLtiPersonOpts,
): Promise<{ userId: UserId; seat?: Seat } | undefined> {
  const { identity, seat } = await lockLtiPerson(ctx, { connection, organization, person });
  if (!seat && !(await hasFreeSeats(ctx, { organizationId: organization.id, quota: memberQuota }))) return;
  if (!identity) return { userId: await createLtiAccount(ctx, { connection, person, signedInAt: signedInAtOf(provisioning) }) };
  await updateLtiPerson(ctx, identity, { connection, person, provisioning });
  return { userId: identity.userId, seat };
}

/** Reads a person's `lti` identity and seat under the lock that a launch and an import of them both take. */
async function lockLtiPerson(ctx: DbContext, opts: LtiPersonOpts) {
  await lockIdentityKey(ctx, identityKeyOf(opts));
  return findLtiPerson(ctx, opts);
}

async function findLtiPerson(ctx: DbContext, { connection, organization, person }: LtiPersonOpts) {
  const identity = await findIdentityBySubject(ctx, identityKeyOf({ connection, person }));
  const seats = identity ? await findMembershipsByUserIdsAndChannel(ctx, { userIds: [identity.userId], channelId: organization.id }) : [];
  return { identity, seat: seats.at(0) };
}

type LtiIdentity = NonNullable<Awaited<ReturnType<typeof findLtiPerson>>['identity']>;

async function updateLtiPerson(
  ctx: DbContext,
  identity: LtiIdentity,
  { connection, person, provisioning }: { connection: LtiConnection; person: LtiPerson; provisioning: LtiProvisioning },
) {
  const email = ltiKeptEmail(person);
  const signedInAt = signedInAtOf(provisioning);
  const signIn = signedInAt ? { lastSignInAt: signedInAt, provenAt: identity.provenAt ?? signedInAt, connectionId: connection.id } : undefined;
  if (signIn || identity.email !== email) await updateIdentity(ctx, { id: identity.id, values: { ...signIn, email } });
  await updateLtiAccountName(ctx, { userId: identity.userId, person, by: writerOf(provisioning, identity.userId) });
}

/**
 * Signs in a person whose `lti` identity's account holds a seat, writing no membership, role or seat.
 * @returns The account; undefined for anyone else, with nothing written.
 */
export async function signInKnownLtiMember(ctx: DbContext, { signedInAt, ...opts }: LtiPersonOpts & { signedInAt: string }) {
  const { identity, seat } = await lockLtiPerson(ctx, opts);
  if (!identity || !seat) return;
  const person = ltiKeptPerson(opts.person, 'organization', seat.role);
  await updateLtiPerson(ctx, identity, { connection: opts.connection, person, provisioning: { via: 'launch', signedInAt } });
  return identity.userId;
}

interface LtiMemberOpts extends LtiPersonOpts {
  channel: MembershipChannel;
}

/** Finds a person who holds a seat and a membership in `channel`, with their role there; undefined for anyone else. */
export async function findLtiMember(ctx: DbContext, { channel, ...opts }: LtiMemberOpts) {
  const { identity, seat } = await findLtiPerson(ctx, opts);
  if (!identity || !seat) return;
  if (channel.entityType === 'organization') return { userId: identity.userId, role: seat.role };
  const [membership] = await findMembershipsByUserIdsAndChannel(ctx, { userIds: [identity.userId], channelId: channel.id });
  return membership && { userId: identity.userId, role: membership.role };
}

/**
 * Finds a person whom a launch would leave as they are, with only reads.
 * @param role - The role the launch gives in `channel`; a seat keeps its own.
 * @returns The account; undefined where a launch would create or change an account, a seat or a role.
 */
export async function findSetUpLtiMember(ctx: DbContext, { role, ...opts }: LtiMemberOpts & { role: MembershipModel['role'] | undefined }) {
  const member = await findLtiMember(ctx, opts);
  return member && (opts.channel.entityType === 'organization' || member.role === role) ? member.userId : undefined;
}

/** Maps LTI roles via `ltiContextRole`; an unknown role falls back to `channelType`'s least privileged role. */
export function ltiRoleIn(channelType: ChannelEntityType, facts: Omit<LtiRoleFacts, 'channelType'>): MembershipModel['role'] | null {
  const role = ltiContextRole({ ...facts, channelType });
  if (role === null) return null;
  const roles: readonly string[] = hierarchy.getRoles(channelType);
  if (roles.includes(role)) return role;
  log.warn('LTI role mapping returned no role of the channel type', { channelType, role, connectionId: facts.connection.id });
  return hierarchy.getLeastPrivilegedRole(channelType);
}

interface ApplyLtiRoleOpts {
  organization: OrganizationModel;
  /** The context's row, which records the memberships the context gives. */
  contextId: string;
  /** The context's channel: the organization, or a channel below it. */
  channel: MembershipChannel;
  userId: UserId;
  seat: Seat | undefined;
  /** The role `ltiRoleIn` maps the person to in the channel. */
  role: MembershipModel['role'];
  /** Decides the writer, and whether the context's records list the person: an import's list holds them. */
  provisioning: LtiProvisioning;
}

/**
 * Gives a person their mapped role in a context's channel below the organization and records the memberships the
 * context gives. A person without a seat is seated first, at the organization's least role, and the context records
 * that seat as given. A seat the person holds keeps its role.
 */
export async function applyLtiRole(ctx: DbContext, { organization, contextId, channel, userId, seat, role, provisioning }: ApplyLtiRoleOpts) {
  const by = writerOf(provisioning, userId);
  const memberships: LtiContextMembership[] = [];
  if (!seat) {
    const organizationRole = hierarchy.getLeastPrivilegedRole('organization');
    const [made] = await insertMemberships(ctx, { items: [{ userId, role: organizationRole, entity: organization, createdBy: by }] });
    memberships.push({ id: made.id, given: true });
  } else memberships.push({ id: seat.id, given: false });

  if (channel.entityType !== 'organization') {
    const [membership] = await findMembershipsByUserIdsAndChannel(ctx, { userIds: [userId], channelId: channel.id });
    if (!membership) {
      const [made] = await insertMemberships(ctx, { items: [{ userId, role, entity: channel, createdBy: by }] });
      memberships.push({ id: made.id, given: true });
    } else {
      if (membership.role !== role) await updateMembershipRole(ctx, { id: membership.id, role, by });
      memberships.push({ id: membership.id, given: false });
    }
  }
  await recordLtiContextMemberships(ctx, { contextId, userId, memberships, listed: provisioning.via === 'import', by });
}
