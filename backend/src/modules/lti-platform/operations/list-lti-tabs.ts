// review:unreviewed

import type { z } from '@hono/zod-openapi';
import type { OrgContext, UserContext } from '#/core/context';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { holdsLtiTabs, linkContext, ltiTabBlockReason } from '#/modules/lti-platform/helpers/context-channel';
import { launchOrigins } from '#/modules/lti-platform/helpers/launch-message';
import { findLtiInstallations, findLtiResourceLinks } from '#/modules/lti-platform/lti-platform-queries';
import type { listLtiChannelTabsQuerySchema } from '#/modules/lti-platform/lti-platform-schema';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';
import { getValidChannel } from '#/permissions/get-valid-channel';

/** Lists all available and placed LTI tabs for a channel; requires channel `update` permission and rejects archived channels. */
export async function listLtiTabsOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, orderBy }: z.infer<typeof listLtiChannelTabsQuerySchema>,
) {
  const { organizationId } = ctx.var;
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  if (!holdsLtiTabs(channelType)) return [];
  const isContext = !!linkContext({ channelType, channelId });
  const { archivedChannelIds } = ctx.var;
  const newLink = { ...channelIdColumnsOf(entity), enabled: true, channelType, channelId };
  const records = await findLtiInstallations(ctx, { organizationId, direction: orderBy.direction });
  const links = await findLtiResourceLinks(ctx, { organizationId, channelId, direction: 'asc' });
  return records.flatMap(({ account, installation, client }) => {
    const link = links.find(({ installationId }) => installationId === account.id);
    const blockReason = ltiTabBlockReason({ link: newLink, account, installation, archivedChannelIds });
    if (account.status === 'pending' || (blockReason && !link)) return [];
    const readsMembers = isContext && !blockReason && installation.grantedScopes.includes(ltiNrps.accessScope);
    return [
      {
        id: account.id,
        name: client.name,
        description: client.ltiToolConfig.description ?? null,
        launchOrigins: launchOrigins(client),
        createdAt: installation.createdAt,
        status: account.status,
        readsMembers,
        blockReason,
        resourceLink: link ? { id: link.id, enabled: link.enabled, audience: link.audience } : null,
      },
    ];
  });
}
