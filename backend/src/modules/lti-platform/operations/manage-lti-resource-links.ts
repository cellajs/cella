// review status:unreviewed

import type { z } from '@hono/zod-openapi';
import type { ChannelEntityType } from 'shared';
import type { OrgContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { withActorRef, withActorRefs } from '#/modules/actors/actor-refs';
import { resolveEntities } from '#/modules/entities/entities-queries';
import { holdsLtiTabs, linkContext, ltiTabRefusal, requireLtiTabOpens } from '#/modules/lti-platform/helpers/context-channel';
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
import type { listLtiChannelTabsQuerySchema, listLtiInstallationTabsQuerySchema } from '#/modules/lti-platform/lti-platform-schema';
import type { LtiAudience, LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { channelIdColumnsOf } from '#/modules/memberships/helpers/membership-helpers';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { partitionByPermission } from '#/permissions/split-by-permission';
import { log } from '#/utils/logger';

/** A resource link as the routes answer it, with its writers still ids. */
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

/**
 * A resource link of the organization, for a caller who may update its channel.
 * @throws AppError 404 `not_found` for no such link, and what `getValidChannel` throws.
 */
async function getUpdatableLtiResourceLink(ctx: UserContext & OrgContext, id: string) {
  const link = await findLtiResourceLink(ctx, { id, organizationId: ctx.var.organizationId });
  if (!link) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  await getValidChannel(ctx, link.channelId, link.channelType, 'update');
  return link;
}

/** A channel's tabs that open for the caller, by the same checks a launch runs. */
export async function getLtiResourceLinksOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, orderBy }: z.infer<typeof listLtiChannelTabsQuerySchema>,
) {
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'read');
  const opener = { personId: ctx.var.user.id, memberships: ctx.var.memberships };
  const { archivedChannelIds } = ctx.var;
  const tabs = await findLtiChannelTabs(ctx, { tenantId: ctx.var.tenantId, channelId, order: orderBy.order });
  const opened = tabs.flatMap(({ resourceLink, account, installation, client }) =>
    !ltiTabRefusal({ link: resourceLink, account, installation, archivedChannelIds }) && opensFor(resourceLink.audience, opener, channelType, entity)
      ? [toLtiResourceLink(resourceLink, client.name)]
      : [],
  );
  return withActorRefs(ctx, opened);
}

/** A channel's LTI tabs, placed or not, for a caller who may update the channel; an archived channel is refused. */
export async function getLtiTabsOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, orderBy }: z.infer<typeof listLtiChannelTabsQuerySchema>,
) {
  const { tenantId } = ctx.var;
  await getValidChannel(ctx, channelId, channelType, 'update');
  if (!holdsLtiTabs(channelType)) return [];
  const isContext = !!linkContext({ channelType, channelId });
  const { archivedChannelIds } = ctx.var;
  const records = await findLtiInstallations(ctx, { tenantId, order: orderBy.order });
  const links = await findLtiResourceLinks(ctx, { tenantId, channelId, order: 'asc' });
  return records.flatMap(({ account, installation, client }) => {
    const link = links.find(({ installationId }) => installationId === account.id);
    const refusal = ltiTabRefusal({ link: { enabled: true, channelType, channelId }, account, installation, archivedChannelIds });
    if (account.status === 'pending' || (refusal && !link)) return [];
    const readsMembers = isContext && !refusal && installation.grantedScopes.includes(ltiNrps.accessScope);
    return [
      {
        id: account.id,
        name: client.name,
        description: client.ltiToolConfig.description ?? null,
        launchOrigins: launchOrigins(client),
        createdAt: installation.createdAt,
        status: account.status,
        readsMembers,
        refusal,
        resourceLink: link ? { id: link.id, enabled: link.enabled, audience: link.audience } : null,
      },
    ];
  });
}

/**
 * Every tab of an installation in the organization, on or off, for a caller who may update the organization.
 * @throws AppError 404 `not_found` for no LTI installation of the tenant.
 */
export async function getLtiInstallationTabsOp(
  ctx: UserContext & OrgContext,
  installationId: string,
  { orderBy }: z.infer<typeof listLtiInstallationTabsQuerySchema>,
) {
  const { tenantId, organizationId } = ctx.var;
  await getValidChannel(ctx, organizationId, 'organization', 'update');
  const found = await findLtiInstallation(ctx, { id: installationId, tenantId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  const { archivedChannelIds } = ctx.var;

  const links = await findLtiResourceLinks(ctx, { tenantId, installationId, organizationId, order: orderBy.order });
  const names = new Map<string, string>();
  const deletable = new Set<string>();
  for (const channelType of new Set(links.map((link) => link.channelType))) {
    const ids = links.filter((link) => link.channelType === channelType).map((link) => link.channelId);
    // Named without a read check: whoever may update the organization sees every place an LTI tool reads people.
    for (const channel of await resolveEntities(ctx, { entityType: channelType, ids, tenantId })) names.set(channel.id, channel.name);
    for (const id of (await partitionByPermission(ctx, 'update', channelType, ids)).allowedIds) deletable.add(id);
  }
  // A link whose channel went between the two reads is left out: a channel takes its links along.
  return links.flatMap((link) => {
    const { id, channelType, channelId, enabled, audience } = link;
    const channelName = names.get(channelId);
    if (channelName === undefined) return [];
    const refusal = ltiTabRefusal({ link, account: found.account, installation: found.installation, archivedChannelIds });
    const archived = archivedChannelIds.has(channelId);
    const isLtiContext = !!linkContext(link);
    return [{ id, channelType, channelId, channelName, enabled, audience, refusal, archived, isLtiContext, deletable: deletable.has(channelId) }];
  });
}

interface CreateLtiResourceLinkInput {
  channelType: ChannelEntityType;
  channelId: string;
  installationId: string;
  audience?: LtiAudience;
}

/**
 * Places an installation in a channel as a tab that is on; in an LTI context its token then reads the channel's people.
 * @throws AppError 404 `not_found` for no LTI installation of the tenant, the refusal the tab would have
 *   (`requireLtiTabOpens`), 409 `resource_already_exists` for one placed in the channel before, and what
 *   `getValidChannel` throws.
 */
export async function createLtiResourceLinkOp(
  ctx: UserContext & OrgContext,
  { channelType, channelId, installationId, audience = 'members' }: CreateLtiResourceLinkInput,
) {
  const { tenantId } = ctx.var;
  const { entity } = await getValidChannel(ctx, channelId, channelType, 'update');
  const found = await findLtiInstallation(ctx, { id: installationId, tenantId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  const { archivedChannelIds } = ctx.var;
  requireLtiTabOpens({ ...found, link: { enabled: true, channelType, channelId }, archivedChannelIds }, { installationId });

  const link = await insertLtiResourceLink(ctx, {
    values: {
      tenantId,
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
 * Changes whom a resource link's tab opens for, or switches the tab on or off.
 * @throws AppError 404 `not_found` once the link or its installation is gone, the refusal for switching on, and what
 *   `getUpdatableLtiResourceLink` throws.
 */
export async function updateLtiResourceLinkOp(ctx: UserContext & OrgContext, id: string, changes: { enabled?: boolean; audience?: LtiAudience }) {
  const link = await getUpdatableLtiResourceLink(ctx, id);
  const found = await findLtiInstallation(ctx, { id: link.installationId, tenantId: ctx.var.tenantId });
  if (!found) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiInstallation' } });
  if (changes.enabled && !link.enabled) {
    const { archivedChannelIds } = ctx.var;
    requireLtiTabOpens({ ...found, link: { ...link, enabled: true }, archivedChannelIds }, { installationId: link.installationId });
  }
  const updated = await updateLtiResourceLink(ctx, { id: link.id, values: changes, by: ctx.var.actor.id });
  // The link was removed while this request ran.
  if (!updated) throw new AppError(404, 'not_found', 'warn', { meta: { resource: 'ltiResourceLink' } });
  if (changes.enabled !== undefined && changes.enabled !== link.enabled)
    log.info(`LTI resource link switched ${changes.enabled ? 'on' : 'off'}`, { resourceLinkId: link.id, installationId: link.installationId });
  return withActorRef(ctx, toLtiResourceLink(updated, found.client.name));
}

/** Removes a tab for good: its resource link and its live launch records. */
export async function deleteLtiResourceLinkOp(ctx: UserContext & OrgContext, id: string) {
  const link = await getUpdatableLtiResourceLink(ctx, id);
  await deleteLtiResourceLink(ctx, { id: link.id });
  log.info('LTI resource link deleted', { resourceLinkId: link.id, installationId: link.installationId });
}
