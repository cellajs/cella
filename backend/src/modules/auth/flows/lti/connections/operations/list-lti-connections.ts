// review:unreviewed

import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { withActorRefs } from '#/modules/actors/actor-refs';
import { ltiConnectionIssues } from '#/modules/auth/flows/lti/lti-contexts-db';
import { countLtiContexts } from '#/modules/auth/flows/lti/lti-contexts-queries';
import type { ServedConnection } from '#/modules/connections/connections-db';
import { findConnectionsByTenant } from '#/modules/connections/connections-queries';
import { getValidChannel } from '#/permissions/get-valid-channel';

/** The LTI connections of the organization, disabled ones included. */
export async function listLtiConnectionsOp(ctx: UserContext & OrgContext) {
  await getValidChannel(ctx, ctx.var.organizationId, 'organization', 'update');
  const { organizationId } = ctx.var;
  return withLtiContextCounts(ctx, organizationId, await findConnectionsByTenant(ctx, { organizationId, kind: 'lti' }));
}

/** One organization's LTI connections as responses return them: with their number of contexts and what stops them from reading members. */
export async function withLtiContextCounts(ctx: DbContext, organizationId: string, connections: ServedConnection[]) {
  const contexts = new Map((await countLtiContexts(ctx, { organizationId })).map((row) => [row.connectionId, row]));
  const listed = connections.map((connection) => {
    const row = contexts.get(connection.id);
    return {
      ...connection,
      contextCount: row?.count ?? 0,
      issueCount: row?.issueCount ?? 0,
      importIssue: ltiConnectionIssues.find((issue) => issue === row?.lastIssue) ?? null,
    };
  });
  return withActorRefs(ctx, listed);
}
