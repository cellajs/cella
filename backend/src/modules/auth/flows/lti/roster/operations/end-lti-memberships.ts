// review:unreviewed

import { hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { dispatchMutation } from '#/lib/mutation-bus';
import type { LtiContextModel } from '#/modules/auth/flows/lti/lti-contexts-db';
import { findLtiContextPeopleBefore, releaseLtiContextMemberships } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { LtiMember } from '#/modules/auth/flows/lti/roster/helpers/platform-memberships';
import type { LtiConnection } from '#/modules/connections/connections-db';
import { holdConnection } from '#/modules/connections/connections-queries';
import { deleteLoneOrganizationMembership, deleteMembershipsByIds } from '#/modules/memberships/memberships-queries';
import { afterMembershipsRemoved } from '#/modules/memberships/operations/batch-delete-members';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { lockIdentityKey } from '#/modules/user/identities-queries';
import { administersNothing } from '#/permissions/federation-roles';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

interface ListedContext {
  connection: LtiConnection;
  context: LtiContextModel;
  organization: OrganizationModel;
}

const organizationRoles: readonly string[] = hierarchy.getRoles('organization');

interface EndUnlistedOpts {
  /** Every person a complete read of the context's members listed as active. */
  listedMembers: LtiMember[];
  /** When the read began: memberships a launch or an import gave after that moment stay. */
  before: string;
  signal?: AbortSignal;
}

/**
 * Ends the memberships an LTI context gave to people whom a complete read of its members no longer lists as active.
 * A list removes only what a list provisioned: a membership from another context or a launch alone stays.
 * @returns `connection_gone` once the connection was deleted, before the next person; `done` otherwise.
 * @throws An abort of `signal` before the next person.
 */
export async function endUnlistedLtiMemberships(target: ListedContext, { listedMembers, before, signal }: EndUnlistedOpts) {
  const subjects = new Set(listedMembers.map(({ user_id }) => user_id));
  const people = (await findLtiContextPeopleBefore(dbCtx, { context: target.context, before })).filter(({ subject }) => !subjects.has(subject));
  for (const person of people) {
    signal?.throwIfAborted();
    const endedIds = await baseDb.transaction((tx) => endPersonLtiMemberships({ var: { db: tx } }, target, person, before));
    if (endedIds === 'connection_gone') return endedIds;
    afterMembershipsRemoved(endedIds.map((id) => ({ id, userId: person.userId })));
  }
  return 'done';
}

/** A person the context gave memberships; `subject` is their platform's `sub`. */
interface Person {
  userId: string;
  subject: string;
}

/**
 * Ends what only this context gave one person, under the lock a launch and an import of them take.
 * A seat whose role administers anything stays: only the app gives such a role.
 * @returns The ids of the ended memberships; `connection_gone`, with nothing written, once the connection is deleted.
 */
async function endPersonLtiMemberships(ctx: DbContext, { connection, context, organization }: ListedContext, person: Person, before: string) {
  if (!(await holdConnection(ctx, { id: connection.id }))) return 'connection_gone';
  await lockIdentityKey(ctx, { kind: 'lti', organizationId: connection.organizationId, provider: connection.issuer, subject: person.subject });
  const ending = await releaseLtiContextMemberships(ctx, { contextId: context.id, userId: person.userId, before });

  const below = ending.filter(({ channelType }) => channelType !== 'organization').map(({ id }) => ({ id }));
  const gone = await deleteMembershipsByIds({ var: { db: ctx.var.db, organizationId: organization.id } }, { rows: below });
  // Before the seat check: an app's handler may end more of the person's memberships, and each one left keeps the seat.
  if (gone.length) await dispatchMutation(ctx, 'membership.deleted', { before: gone });
  const seat = ending.find(({ channelType }) => channelType === 'organization');
  if (seat && organizationRoles.includes(seat.role) && administersNothing('organization', seat.role)) {
    const lone = await deleteLoneOrganizationMembership(ctx, { id: seat.id, role: seat.role });
    if (lone) {
      await dispatchMutation(ctx, 'membership.deleted', { before: [lone] });
      gone.push(lone);
    }
  }
  const ended = gone.map(({ id }) => id);
  if (ended.length) log.info('LTI memberships ended', { contextId: context.id, userId: person.userId, count: ended.length });
  return ended;
}
