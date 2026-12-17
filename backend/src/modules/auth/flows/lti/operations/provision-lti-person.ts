// review:unreviewed

import {
  type ChannelEntityType,
  type EntityHierarchy,
  type EntityType,
  hierarchy,
  type PolicyMatrix,
  policyMatrix,
  type RestrictionCap,
  resolveHierarchy,
} from 'shared';
import type { DbContext } from '#/core/context';
import type { ActorId, UserId } from '#/db/utils/ids';
import { type LtiRoleFacts, ltiContextRole } from '#/modules/auth/flows/lti/lti-context-channel.app';
import { type LtiContextMembership, recordLtiContextMemberships } from '#/modules/auth/flows/lti/lti-contexts-queries';
import { createLtiAccount, type LtiPerson, ltiKeptEmail, nameLtiAccount } from '#/modules/auth/flows/lti/operations/create-lti-account';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { broughtAlongOrganizationRole, type MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import { clearBroughtAlong, findMembershipsByUserIdsAndChannel, updateMembershipRole } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findIdentityBySubject, lockIdentityKey, updateIdentity } from '#/modules/user/identities-queries';
import { capFederationRole, roleCells } from '#/permissions/federation-roles';
import { log } from '#/utils/logger';

/**
 * Refuses a brought-along organization role that is elevated or grants anything on `user` or on the channels below.
 * A launch in a channel below the organization opens that channel and nothing else of the organization.
 * @throws Error naming the organization role and each cell that grants.
 */
export const validateBroughtAlongRoleOpensNothing = (entityHierarchy: EntityHierarchy = hierarchy, policies: PolicyMatrix = policyMatrix) => {
  const { hierarchy: resolved, channelEntityTypes } = resolveHierarchy({ hierarchy: entityHierarchy });
  const organizationRole = resolved.broughtAlongRole;
  if (organizationRole === undefined) return;
  const judged: EntityType[] = ['user', ...channelEntityTypes.filter((type) => type !== 'organization')];
  const refusal = (opens: string) =>
    new Error(
      `LTI tool: a membership below the organization brings along organization role "${organizationRole}", which ${opens}. ` +
        'Name a broughtAlongRole that is not elevated and grants nothing on user or on the channels below the organization.',
    );
  if (resolved.elevatedRoles.has(`organization:${organizationRole}`)) throw refusal('is elevated');
  const grants = roleCells(policies, `organization:${organizationRole}`, judged);
  if (grants.length) throw refusal(`grants ${grants.join(', ')} at the organization`);
};

/** A person's organization membership. */
type Seat = Pick<MembershipModel, 'id' | 'role' | 'broughtAlong'>;

interface LtiPersonOpts {
  connection: LtiConnection;
  organization: OrganizationModel;
  person: LtiPerson;
}

/** Reads a person's `lti` identity and seat under the lock that a launch and an import of them both take. */
const lockLtiPerson = async (ctx: DbContext, { connection, organization, person }: LtiPersonOpts) => {
  const key = { kind: 'lti', tenantId: connection.tenantId, provider: connection.issuer, subject: person.sub } as const;
  await lockIdentityKey(ctx, key);
  const identity = await findIdentityBySubject(ctx, key);
  const seats = identity ? await findMembershipsByUserIdsAndChannel(ctx, { userIds: [identity.userId], channelId: organization.id }) : [];
  return { identity, seat: seats.at(0) };
};

type LtiIdentity = NonNullable<Awaited<ReturnType<typeof lockLtiPerson>>['identity']>;

/** How a person is provisioned: a launch signs them in, a member import writes as the connection's service account. */
export type LtiProvisioning = { via: 'launch'; signedInAt: string } | { via: 'import'; by: ActorId };

/** Who writes what a provisioning changes: the person for a launch, the service account for an import. */
const writerOf = (provisioning: LtiProvisioning, userId: UserId): ActorId => (provisioning.via === 'import' ? provisioning.by : userId);

const signedInAtOf = (provisioning: LtiProvisioning) => (provisioning.via === 'launch' ? provisioning.signedInAt : undefined);

const updateLtiPerson = async (
  ctx: DbContext,
  identity: LtiIdentity,
  { connection, person, provisioning }: { connection: LtiConnection; person: LtiPerson; provisioning: LtiProvisioning },
) => {
  const email = ltiKeptEmail(person);
  const signedInAt = signedInAtOf(provisioning);
  const signIn = signedInAt ? { lastSignInAt: signedInAt, provenAt: identity.provenAt ?? signedInAt, connectionId: connection.id } : undefined;
  if (signIn || identity.email !== email) await updateIdentity(ctx, { id: identity.id, values: { ...signIn, email } });
  await nameLtiAccount(ctx, { userId: identity.userId, person, by: writerOf(provisioning, identity.userId) });
};

interface ProvisionLtiPersonOpts extends LtiPersonOpts {
  /** The tenant's member limit (`restrictions.quotas.user`). */
  memberQuota: RestrictionCap;
  provisioning: LtiProvisioning;
}

/**
 * Finds or creates the account of a person a platform names, by their `lti` identity.
 * @returns The account and its seat; undefined when the person needs a seat and none is left, with nothing written.
 */
export const provisionLtiPerson = async (
  ctx: DbContext,
  { connection, organization, memberQuota, person, provisioning }: ProvisionLtiPersonOpts,
): Promise<{ userId: UserId; seat?: Seat } | undefined> => {
  const { identity, seat } = await lockLtiPerson(ctx, { connection, organization, person });
  if (!seat && !(await hasFreeSeats(ctx, { tenantId: organization.tenantId, organizationId: organization.id, quota: memberQuota }))) return;
  if (!identity) return { userId: await createLtiAccount(ctx, { connection, person, signedInAt: signedInAtOf(provisioning) }) };
  await updateLtiPerson(ctx, identity, { connection, person, provisioning });
  return { userId: identity.userId, seat };
};

/**
 * Signs in a person whose `lti` identity's account holds a seat, writing no membership, role or seat.
 * @returns The account; undefined for anyone else, with nothing written.
 */
export const signInKnownLtiMember = async (ctx: DbContext, { signedInAt, ...opts }: LtiPersonOpts & { signedInAt: string }) => {
  const { identity, seat } = await lockLtiPerson(ctx, opts);
  if (!identity || !seat) return;
  await updateLtiPerson(ctx, identity, { ...opts, provisioning: { via: 'launch', signedInAt } });
  return identity.userId;
};

/** An answer of `ltiContextRole` that is no role of `channelType` falls back to that type's least privileged role. */
export const ltiRoleIn = (channelType: ChannelEntityType, facts: Omit<LtiRoleFacts, 'channelType'>): MembershipModel['role'] | null => {
  const role = ltiContextRole({ ...facts, channelType });
  if (role === null) return null;
  const roles: readonly string[] = hierarchy.getRoles(channelType);
  if (roles.includes(role)) return role;
  log.warn('LTI role mapping answered no role of the channel type', { channelType, role, connectionId: facts.connection.id });
  return hierarchy.getLeastPrivilegedRole(channelType);
};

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
 * Gives a person their mapped role in the context's channel and records the memberships the context gives.
 * An organization role only goes up, and never to a role that administers anything in the organization.
 * A person without a seat is seated first: the channel's membership then brings along no organization membership.
 */
export const applyLtiRole = async (ctx: DbContext, { organization, contextId, channel, userId, seat, role, provisioning }: ApplyLtiRoleOpts) => {
  const by = writerOf(provisioning, userId);
  const organizationRole = capFederationRole('organization', channel.entityType === 'organization' ? role : broughtAlongOrganizationRole());
  const memberships: LtiContextMembership[] = [];
  if (!seat) {
    const [made] = await insertMemberships(ctx, { items: [{ userId, role: organizationRole, entity: organization, createdBy: by }] });
    memberships.push({ id: made.id, given: true });
  } else {
    const contextIsOrganization = channel.entityType === 'organization';
    if (contextIsOrganization && hierarchy.outranks('organization', organizationRole, seat.role))
      await updateMembershipRole(ctx, { id: seat.id, role: organizationRole, by });
    else if (contextIsOrganization && seat.broughtAlong) await clearBroughtAlong(ctx, { userIds: [userId], channelId: organization.id, by });
    memberships.push({ id: seat.id, given: contextIsOrganization && seat.broughtAlong });
  }

  if (channel.entityType !== 'organization') {
    const [membership] = await findMembershipsByUserIdsAndChannel(ctx, { userIds: [userId], channelId: channel.id });
    if (!membership) {
      const [made] = await insertMemberships(ctx, { items: [{ userId, role, entity: channel, createdBy: by, federated: true }] });
      memberships.push({ id: made.id, given: true });
    } else {
      if (membership.role !== role) await updateMembershipRole(ctx, { id: membership.id, role, by });
      else if (membership.broughtAlong) await clearBroughtAlong(ctx, { userIds: [userId], channelId: channel.id, by });
      memberships.push({ id: membership.id, given: membership.broughtAlong });
    }
  }
  await recordLtiContextMemberships(ctx, { contextId, userId, memberships, listed: provisioning.via === 'import', by });
};
