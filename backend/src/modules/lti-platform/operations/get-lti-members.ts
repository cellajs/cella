// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { Env, OrgContext } from '#/core/context';
import { AppError } from '#/core/error';
import { lisRoleUri } from '#/lib/lti-vocabulary';
import { resolveEntity } from '#/modules/entities/entities-queries';
import { ltiMembershipsUrl } from '#/modules/lti-platform/helpers/launch-message';
import { ltiRolesIn } from '#/modules/lti-platform/helpers/lti-roles';
import { releasedClaims } from '#/modules/lti-platform/helpers/platform-offer';
import { findLtiMembers } from '#/modules/lti-platform/lti-platform-queries';
import type { listLtiMembersQuerySchema, ltiMembershipContainerSchema, ltiMembershipsParamSchema } from '#/modules/lti-platform/lti-platform-schema';
import { accessFrom } from '#/permissions/access';
import { requirePeopleRead } from '#/permissions/visible-people';

type LtiToolContext = { var: OrgContext['var'] & Pick<Env['Variables'], 'ltiInstallation'> };

type LtiMember = z.infer<typeof ltiMembershipContainerSchema>['members'][number];

/** How many reads of `limit` people one page makes at most, to fill a page a role filter thins. */
const maxReads = 10;

/**
 * A page of the channel's members the tab's binding reads, masked by the token, as an NRPS membership container.
 * With `role`, a page makes at most `maxReads` reads and may hold fewer than `limit` while more members follow.
 * @param search The query the page was read with, kept in the container's `id`.
 * @returns The container, and the address of the next page while the channel lists more.
 * @throws AppError 404 `not_found` with the channel's `entityType` for a channel that is gone; 403 `forbidden`
 *   (`entityType: 'user'`) when the binding or the token's scopes read no people there; 400 `lti_rlid_unsupported` for
 *   `rlid`; 500 on a route without `ltiToolGuard`, which sets no installation.
 */
export async function getLtiMembersOp(
  ctx: LtiToolContext,
  path: z.infer<typeof ltiMembershipsParamSchema>,
  { role, limit, after, rlid }: z.infer<typeof listLtiMembersQuerySchema>,
  search: string,
) {
  const { tenantId, organizationId, ltiInstallation } = ctx.var;
  const { channelType } = path;
  if (!ltiInstallation) throw new AppError(500, 'server_error', 'error', { meta: { reason: 'lti_installation_missing' } });
  if (rlid) throw new AppError(400, 'lti_rlid_unsupported', 'info');
  const channel = await resolveEntity(ctx, { entityType: channelType, identifier: path.channelId, tenantId });
  if (!channel) throw new AppError(404, 'not_found', 'warn', { entityType: channelType });
  requirePeopleRead(ctx, channelType, channel);
  const access = accessFrom(ctx);

  const { installation, client } = ltiInstallation;
  const wanted = role && lisRoleUri(role);
  const members: LtiMember[] = [];
  let cursor = after;
  let listed = false;
  for (let reads = 0; reads < maxReads && !listed && members.length < limit; reads++) {
    const people = await findLtiMembers(ctx, { organizationId, channelType, channelId: channel.id, access, after: cursor, limit: limit + 1 });
    const read = people.slice(0, limit);
    let taken = 0;
    for (const person of read) {
      if (members.length === limit) break;
      taken += 1;
      cursor = person.id;
      const roles = ltiRolesIn(person.id, { channelType, channelId: channel.id, organizationId, role: person.role }, channelType, channel);
      if (wanted && !roles.includes(wanted)) continue;
      members.push({
        user_id: person.id,
        roles,
        status: 'Active',
        ...releasedClaims(installation.releasedFields, client.ltiToolConfig.claims, person),
      });
    }
    listed = people.length <= limit && taken === read.length;
  }

  const address = ltiMembershipsUrl({ tenantId: ctx.var.tenantId, organizationId }, path);
  const next = new URLSearchParams({ limit: String(limit), ...(role && { role }), ...(cursor && { after: cursor }) });
  const container = { id: `${address}${search}`, context: { id: channel.id, label: channel.slug, title: channel.name }, members };
  return { container, nextUrl: listed ? undefined : `${address}?${next}` };
}
