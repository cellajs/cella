// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import type { OrgContext, UserContext } from '#/core/context';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { holdsLtiTabs, linkContext, ltiTabBlockReason, requireLtiTabOpens } from '#/modules/lti-platform/helpers/context-channel';
import { launchOrigins } from '#/modules/lti-platform/helpers/launch-message';
import { opensFor } from '#/modules/lti-platform/helpers/tab-audience';
import {
  deleteLtiResourceLink,
  findLtiChannelTabs,
  findLtiInstallation,
  findLtiInstallations,
  findLtiResourceLink,
  findLtiResourceLinks,
  insertLtiResourceLink,
  updateLtiResourceLink,
} from '#/modules/lti-platform/lti-platform-queries';
import type {
  createLtiResourceLinkBodySchema,
  listLtiChannelTabsQuerySchema,
  listLtiInstallationTabsQuerySchema,
  updateLtiResourceLinkBodySchema,
} from '#/modules/lti-platform/lti-platform-schema';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { partitionByPermission } from '#/permissions/split-by-permission';
import { log } from '#/utils/logger';

/** Projects a resource link row for API responses before actor-ref hydration. */
const toLtiResourceLink = (link: LtiResourceLinkModel, title: string) => ({
  id: link.id,
  channelType: link.channelType,
  channelId: link.channelId,
  installationId: link.installationId,
  title,
  enabled: link.enabled,
  audience: link.audience,
  createdAt: link.createdAt,
  updatedAt: link.updatedAt,
  createdBy: link.createdBy,
  updatedBy: link.updatedBy,
});

/** Loads an organization resource link and checks `update` permission on its channel. */
async function getUpdatableLtiResourceLink(ctx: UserContext & OrgContext, id: string) {
  const link = await findLtiResourceLink(ctx, { id, organizationId: ctx.var.organizationId });
  if (!link) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  await getValidChannel(ctx, link.channelId, link.channelType, 'update');
  return link;
}

/** Lists a channel's active LTI tabs accessible to the caller using launch eligibility rules. */
export async function listLtiResourceLinksOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, orderBy }: z.infer<typeof listLtiChannelTabsQuerySchema>,
) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'read');
  const opener = { personId: ctx.var.user.id, memberships: ctx.var.memberships };
  const { archivedChannelIds } = ctx.var;
  const tabs = await findLtiChannelTabs(ctx, { organizationId: ctx.var.organizationId, channelId, direction: orderBy.direction });
  const opened = tabs.flatMap(({ resourceLink, account, installation, client }) =>
    !ltiTabBlockReason({ link: resourceLink, account, installation, archivedChannelIds }) &&
    opensFor(resourceLink.audience, opener, channelType, entity)
      ? [toLtiResourceLink(resourceLink, client.name)]
      : [],
  );
  return withActorRefs(ctx, opened);
}

/** Lists all available and placed LTI tabs for a channel; requires channel `update` permission and rejects archived channels. */
export async function listLtiTabsOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, orderBy }: z.infer<typeof listLtiChannelTabsQuerySchema>,
) {
  const { organizationId } = ctx.var;
  await getValidChannel(ctx, channelId, channelType, 'update');
  if (!holdsLtiTabs(channelType)) return [];
  const isContext = !!linkContext({ channelType, channelId });
  const { archivedChannelIds } = ctx.var;
  const records = await findLtiInstallations(ctx, { organizationId, direction: orderBy.direction });
  const links = await findLtiResourceLinks(ctx, { organizationId, channelId, direction: 'asc' });
  return records.flatMap(({ account, installation, client }) => {
    const link = links.find(({ installationId }) => installationId === account.id);
    const blockReason = ltiTabBlockReason({ link: { enabled: true, channelType, channelId }, account, installation, archivedChannelIds });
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

/** Lists all tabs for an LTI installation across the organization; requires organization `update` permission. */
export async function listLtiInstallationTabsOp(
  ctx: UserContext & OrgContext,
  installationId: string,
  { orderBy }: z.infer<typeof listLtiInstallationTabsQuerySchema>,
) {
  const { organizationId } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');
  const found = await findLtiInstallation(ctx, { id: installationId, organizationId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  const { archivedChannelIds } = ctx.var;

  const links = await findLtiResourceLinks(ctx, { organizationId, installationId, direction: orderBy.direction });
  const names = new Map<string, string>();
  const deletable = new Set<string>();
  for (const channelType of new Set(links.map((link) => link.channelType))) {
    const ids = links.filter((link) => link.channelType === channelType).map((link) => link.channelId);
    // Resolved without channel read checks: organization editors can audit all channels exposing members to an LTI tool.
    for (const channel of await resolveEntities(ctx, { entityType: channelType, ids, organizationId })) names.set(channel.id, channel.name);
    for (const id of (await partitionByPermission(ctx, 'update', channelType, ids)).allowedIds) deletable.add(id);
  }
  // Skip links whose channel was deleted between reads.
  return links.flatMap((link) => {
    const { id, channelType, channelId, enabled, audience } = link;
    const channelName = names.get(channelId);
    if (channelName === undefined) return [];
    const blockReason = ltiTabBlockReason({ link, account: found.account, installation: found.installation, archivedChannelIds });
    const archived = archivedChannelIds.has(channelId);
    const isLtiContext = !!linkContext(link);
    return [{ id, channelType, channelId, channelName, enabled, audience, blockReason, archived, isLtiContext, deletable: deletable.has(channelId) }];
  });
}

/**
 * Creates an enabled LTI resource link (page tab) in a channel.
 * @throws AppError 404 (missing installation), 403/409 from `requireLtiTabOpens` or duplicate placement, and `getValidChannel` errors.
 */
export async function createLtiResourceLinkOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, installationId, audience = 'members' }: z.infer<typeof createLtiResourceLinkBodySchema>,
) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  const found = await findLtiInstallation(ctx, { id: installationId, organizationId: ctx.var.organizationId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  const { archivedChannelIds } = ctx.var;
  requireLtiTabOpens({ ...found, link: { enabled: true, channelType, channelId }, archivedChannelIds }, { installationId });

  const link = await insertLtiResourceLink(ctx, {
    values: {
      channelType,
      channelId,
      ...channelIdColumnsOf(entity),
      installationId: found.account.id,
      audience,
      createdBy: ctx.var.actor.id,
    },
  });
  log.info('LTI resource link created', { resourceLinkId: link.id, installationId, channelType, channelId });
  return withActorRef(ctx, toLtiResourceLink(link, found.client.name));
}

/**
 * Updates an LTI resource link's audience or enabled state.
 * @throws AppError 404 (missing link or installation), 403/409 when re-enabling a blocked tab, and `getUpdatableLtiResourceLink` errors.
 */
export async function updateLtiResourceLinkOp(ctx: UserContext & OrgContext, id: string, changes: z.infer<typeof updateLtiResourceLinkBodySchema>) {
  const link = await getUpdatableLtiResourceLink(ctx, id);
  const found = await findLtiInstallation(ctx, { id: link.installationId, organizationId: ctx.var.organizationId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  if (changes.enabled && !link.enabled) {
    const { archivedChannelIds } = ctx.var;
    requireLtiTabOpens({ ...found, link: { ...link, enabled: true }, archivedChannelIds }, { installationId: link.installationId });
  }
  const updated = await updateLtiResourceLink(ctx, { id: link.id, values: changes, by: ctx.var.actor.id });
  if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  if (changes.enabled !== undefined && changes.enabled !== link.enabled)
    log.info(`LTI resource link switched ${changes.enabled ? 'on' : 'off'}`, { resourceLinkId: link.id, installationId: link.installationId });
  return withActorRef(ctx, toLtiResourceLink(updated, found.client.name));
}

/** Deletes an LTI resource link and its active launch records. */
export async function deleteLtiResourceLinkOp(ctx: UserContext & OrgContext, id: string) {
  const link = await getUpdatableLtiResourceLink(ctx, id);
  await deleteLtiResourceLink(ctx, { id: link.id });
  log.info('LTI resource link deleted', { resourceLinkId: link.id, installationId: link.installationId });
}
