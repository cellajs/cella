// review:unreviewed

import { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import type { RestrictionCap } from 'shared';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import type { ServiceAccountId } from '#/db/utils/ids';
import type { BackendQueue } from '#/lib/module';
import { getPgBoss } from '#/lib/pg-boss';
import { ltiImportsRole } from '#/lti.app';
import type { LtiContextModel, LtiImportIssue } from '#/modules/auth/flows/lti/lti-contexts-db';
import { findLtiContextById, recordLtiImport } from '#/modules/auth/flows/lti/lti-contexts-queries';
import {
  type FetchLtiMembersOpts,
  fetchLtiMembers,
  isFilteredMembershipsUrl,
  type LtiMember,
} from '#/modules/auth/flows/lti/roster/helpers/platform-memberships';
import { resolveLtiServiceAccountId } from '#/modules/auth/flows/lti/roster/operations/connection-service-account';
import { ltiKeptPerson, ltiPersonOf } from '#/modules/auth/flows/lti/roster/operations/create-lti-account';
import { endUnlistedLtiMemberships } from '#/modules/auth/flows/lti/roster/operations/end-lti-memberships';
import { applyLtiRole, findLtiMember, ltiRoleIn, provisionLtiPerson } from '#/modules/auth/flows/lti/roster/operations/provision-lti-person';
import { isLtiConnection, type LtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById, holdConnection } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { tenantRejection } from '#/modules/tenants/tenant-serving';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { isChannelOrAncestorArchived } from '#/permissions/archive';
import { getIsoDate, isoDateAgo } from '#/utils/iso-date';
import { log } from '#/utils/logger';
import { TimeSpan } from '#/utils/time-span';

const dbCtx = { var: { db: baseDb } };

/** Within this period after a context's import, no launch and no job's first attempt starts another import. */
const importPeriod = new TimeSpan(10, 'm');

const importRetryLimit = 5;

/** Past this, the job store fails the import's job and aborts its `signal`. */
const importBudgetSeconds = 120;

const importedLately = ({ importRanAt }: LtiContextModel) => !!importRanAt && importRanAt > isoDateAgo(importPeriod);

interface ImportTarget {
  connection: LtiConnection;
  context: LtiContextModel;
  channel: MembershipChannel;
  organization: OrganizationModel;
  memberQuota: RestrictionCap;
  by: ServiceAccountId;
}

interface ImportLtiMembersOpts extends FetchLtiMembersOpts {
  /** False when the job will try a failed import again: the failure records `retrying`. */
  isLastAttempt?: boolean;
}

/**
 * Imports the people a platform lists as active for an LTI context into the context's channel.
 * Running it twice, or beside a launch of a listed person, still makes one account per person.
 * @throws A failure after the service account is known, recorded as `retrying` or, on the last attempt, `failed`.
 */
export async function importLtiMembersOp(contextId: string, { isLastAttempt = true, ...options }: ImportLtiMembersOpts = {}) {
  const context = await findLtiContextById(dbCtx, { id: contextId });
  const connection = context?.connectionId && (await findConnectionById(dbCtx, { id: context.connectionId }));
  if (!context?.membershipsUrl || !connection || !isLtiConnection(connection)) return;

  const by = await resolveLtiServiceAccountId(dbCtx, connection);
  if (!by) return;
  const record = (foundCount: number, issue: LtiImportIssue | null) => recordLtiImport(dbCtx, { id: context.id, foundCount, issue, by });

  try {
    const [tenant, organization, channel] = await Promise.all([
      findTenant(dbCtx, { where: eq(tenantsTable.id, connection.organizationId) }),
      findOrganizationById(dbCtx, { id: connection.organizationId }),
      resolveEntity(dbCtx, { entityType: context.channelType, identifier: context.channelId, organizationId: connection.organizationId }),
    ]);
    if (
      connection.status !== 'active' ||
      !tenant ||
      tenantRejection(tenant) ||
      !organization ||
      !channel ||
      (await isChannelOrAncestorArchived(dbCtx, channel))
    )
      return record(0, 'inactive');

    const readFrom = getIsoDate();
    const read = await fetchLtiMembers(connection, context.membershipsUrl, options);
    if ('rejection' in read) return record(0, read.rejection);

    const target: ImportTarget = { connection, context, channel, organization, memberQuota: tenant.restrictions.quotas.user, by };
    let issue: LtiImportIssue | null = read.issue;
    for (const person of read.people) {
      options.signal?.throwIfAborted();
      const outcome = await baseDb.transaction((tx) => importPerson({ var: { db: tx } }, target, person));
      if (outcome === 'connection_gone') return;
      // Recorded issue, highest first: `member_limit`, which an admin acts on, then the read's `issue`, then `no_role`.
      if (outcome === 'member_limit') issue = outcome;
      else if (outcome === 'no_role' && !issue) issue = outcome;
    }
    // Only a whole, unfiltered list with no unreadable row and an active member shows who left.
    if (!read.issue && read.people.length && !isFilteredMembershipsUrl(context.membershipsUrl)) {
      const outcome = await endUnlistedLtiMemberships(target, { listedMembers: read.people, before: readFrom, signal: options.signal });
      if (outcome === 'connection_gone') return;
    }
    await record(read.people.length, issue);
    log.info('LTI members imported', { contextId: context.id, connectionId: connection.id, read: read.people.length, issue });
  } catch (error) {
    await record(0, isLastAttempt ? 'failed' : 'retrying');
    throw error;
  }
}

/**
 * Writes one listed person under the lock a launch of them takes; any outcome but `imported` writes nothing.
 * @returns `member_limit` when the person needs a seat and the tenant has reached its member limit, `left_out` when the
 *   app imports nobody new of their role.
 */
async function importPerson(ctx: DbContext, { connection, context, channel, organization, memberQuota, by }: ImportTarget, person: LtiMember) {
  if (!(await holdConnection(ctx, { id: connection.id }))) return 'connection_gone';
  const role = ltiRoleIn(channel.entityType, { ltiRoles: person.roles, connection });
  if (!role) return 'no_role';
  const listed = ltiKeptPerson(ltiPersonOf(person.user_id, person), channel.entityType, role);
  // A member stays in step whatever their role: a teacher whom the platform made a student loses the teacher's role here.
  if (!ltiImportsRole(channel.entityType, role) && !(await findLtiMember(ctx, { connection, organization, person: listed, channel })))
    return 'left_out';
  const provisioning = { via: 'import', by } as const;
  const provisioned = await provisionLtiPerson(ctx, {
    connection,
    organization,
    memberQuota,
    person: listed,
    provisioning,
  });
  if (!provisioned) return 'member_limit';
  await applyLtiRole(ctx, { organization, contextId: context.id, channel, userId: provisioned.userId, seat: provisioned.seat, role, provisioning });
  return 'imported';
}

/** A job carries only the context id: the handler reads everything else again. */
const importJobSchema = z.object({ contextId: z.uuid() });

/**
 * The member import's queue: per context one job waits and one runs, and a connection's imports run one at a time.
 * A failed import is retried and never forgets the member list URL.
 */
export const ltiMemberImportQueue = {
  name: 'lti.import-members',
  policy: 'stately',
  retryLimit: importRetryLimit,
  retryDelay: 60,
  retryBackoff: true,
  retryDelayMax: 60 * 60,
  expireInSeconds: importBudgetSeconds,
  work: { localConcurrency: 4, groupConcurrency: 1 },
  handler: async (jobs) => {
    for (const job of jobs) {
      const data = importJobSchema.safeParse(job.data).data;
      const context = data && (await findLtiContextById(dbCtx, { id: data.contextId }));
      if (!context?.connectionId || (job.retryCount === 0 && importedLately(context))) continue;
      await importLtiMembersOp(context.id, { isLastAttempt: job.retryCount >= importRetryLimit, signal: job.signal });
    }
  },
} satisfies BackendQueue;

/** Queues a member import of the context; a job store rejection is logged, never thrown. */
export async function requestLtiMemberImport(context: LtiContextModel) {
  const { connectionId } = context;
  if (!context.membershipsUrl || !connectionId || importedLately(context)) return;
  try {
    const boss = await getPgBoss('producer');
    await boss.send(ltiMemberImportQueue.name, { contextId: context.id }, { singletonKey: context.id, group: { id: connectionId } });
  } catch (err) {
    log.warn('LTI member import not queued', { contextId: context.id, err });
  }
}
