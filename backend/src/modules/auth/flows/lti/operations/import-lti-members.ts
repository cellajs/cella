import { z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import type { RestrictionCap } from 'shared';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import type { ServiceAccountId } from '#/db/utils/ids';
import type { BackendQueue, MembershipEntity } from '#/lib/module';
import { getPgBoss } from '#/lib/pg-boss';
import {
  isFilteredMembershipsUrl,
  type LtiMember,
  type ReadLtiMembersOptions,
  readLtiMembers,
} from '#/modules/auth/flows/lti/helpers/platform-memberships';
import type { LtiContextModel, LtiImportIssue } from '#/modules/auth/flows/lti/lti-contexts-db';
import { findLtiContextById, recordLtiImport } from '#/modules/auth/flows/lti/lti-contexts-queries';
import { admitLtiPerson, applyLtiRole, ltiRoleIn } from '#/modules/auth/flows/lti/operations/admit-lti-person';
import { connectionServiceAccountId } from '#/modules/auth/flows/lti/operations/connection-service-account';
import { endUnlistedLtiMemberships } from '#/modules/auth/flows/lti/operations/end-lti-memberships';
import { isLtiConnection, type LtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById, holdConnection } from '#/modules/connections/connections-queries';
import { resolveEntity } from '#/modules/entities/entities-queries';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { archiveClosesJoin } from '#/permissions/archive';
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
  channel: MembershipEntity;
  organization: OrganizationModel;
  memberQuota: RestrictionCap;
  by: ServiceAccountId;
}

/**
 * Writes one listed person under the lock a launch of them takes; any outcome but `imported` writes nothing.
 * @returns `member_limit` when the person needs a seat and the tenant's member limit leaves none.
 */
const importPerson = async (ctx: DbContext, { connection, context, channel, organization, memberQuota, by }: ImportTarget, person: LtiMember) => {
  if (!(await holdConnection(ctx, { id: connection.id }))) return 'connection_gone';
  const role = ltiRoleIn(channel.entityType, { ltiRoles: person.roles, connection });
  if (!role) return 'no_role';
  const { user_id: sub, name, given_name: givenName, family_name: familyName, email } = person;
  const admitted = await admitLtiPerson(ctx, { connection, organization, memberQuota, person: { sub, name, givenName, familyName, email }, by });
  if (!admitted) return 'member_limit';
  await applyLtiRole(ctx, { organization, contextId: context.id, listed: true, channel, userId: admitted.userId, seat: admitted.seat, role, by });
  return 'imported';
};

interface ImportLtiMembersOpts extends ReadLtiMembersOptions {
  /** False when the job will try a failed import again: the failure records `retrying`. */
  lastAttempt?: boolean;
}

/** These refusals forget the member list address until a launch names it again. */
const forgetsAddress = new Set<LtiImportIssue>(['scope_not_granted', 'members_refused']);

/**
 * Imports the people a platform lists as active for an LTI context into the context's channel.
 * Running it twice, or beside a launch of a listed person, still makes one account per person.
 * @throws A failure after the service account is known, recorded as `retrying` or, on the last attempt, `failed`.
 */
export async function importLtiMembersOp(contextId: string, { lastAttempt = true, ...options }: ImportLtiMembersOpts = {}) {
  const context = await findLtiContextById(dbCtx, { id: contextId });
  const connection = context?.connectionId && (await findConnectionById(dbCtx, { id: context.connectionId }));
  if (!context?.membershipsUrl || !connection || !isLtiConnection(connection)) return;

  const by = await connectionServiceAccountId(dbCtx, connection);
  if (!by) return;
  const record = (readCount: number, issue: LtiImportIssue | null) => recordLtiImport(dbCtx, { id: context.id, readCount, issue, by });

  try {
    const [tenant, organization, channel] = await Promise.all([
      findTenant(dbCtx, { where: eq(tenantsTable.id, connection.tenantId) }),
      findOrganizationByTenant(dbCtx, { tenantId: connection.tenantId }),
      resolveEntity(dbCtx, { entityType: context.channelType, identifier: context.channelId, tenantId: connection.tenantId }),
    ]);
    if (connection.status !== 'active' || !tenant || tenantRefusal(tenant) || !organization || !channel || (await archiveClosesJoin(dbCtx, channel)))
      return record(0, 'inactive');

    const readFrom = getIsoDate();
    const read = await readLtiMembers(connection, context.membershipsUrl, options);
    if ('refusal' in read) {
      return recordLtiImport(dbCtx, { id: context.id, readCount: 0, issue: read.refusal, forgetAddress: forgetsAddress.has(read.refusal), by });
    }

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
      const ended = await endUnlistedLtiMemberships(target, { listed: read.people, before: readFrom, signal: options.signal });
      if (ended === 'connection_gone') return;
    }
    await record(read.people.length, issue);
    log.info('LTI members imported', { contextId: context.id, connectionId: connection.id, read: read.people.length, issue });
  } catch (error) {
    await record(0, lastAttempt ? 'failed' : 'retrying');
    throw error;
  }
}

/** A job carries only the context id: the handler reads everything else again. */
const importJobSchema = z.object({ contextId: z.uuid() });

/**
 * The member import's queue: per context one job waits and one runs, and a connection's imports run one at a time.
 * A failed import is retried and never forgets the member list address.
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
      await importLtiMembersOp(context.id, { lastAttempt: job.retryCount >= importRetryLimit, signal: job.signal });
    }
  },
} satisfies BackendQueue;

/** Queues a member import of the context; a job store that refuses the job is logged, never thrown. */
export const requestLtiMemberImport = async (context: LtiContextModel) => {
  const { connectionId } = context;
  if (!context.membershipsUrl || !connectionId || importedLately(context)) return;
  try {
    const boss = await getPgBoss('producer');
    await boss.send(ltiMemberImportQueue.name, { contextId: context.id }, { singletonKey: context.id, group: { id: connectionId } });
  } catch (err) {
    log.warn('LTI member import not queued', { contextId: context.id, err });
  }
};
