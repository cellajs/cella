// review:unreviewed

import { type AncestorIdColumns, type ChannelEntityType, hierarchy, isBlockedByArchive, rowToCheck } from 'shared';
import { AppError } from '#/core/app-error';
import { ltiContextTypes } from '#/lti.app';
import type { LtiInstallationModel } from '#/modules/lti-platform/lti-installations-db';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/** Returns the LTI context descriptor for a resource link's channel, or null if the channel type has no LIS context types. */
export const linkContext = ({ channelType, channelId }: Pick<LtiResourceLinkModel, 'channelType' | 'channelId'>) => {
  const types = ltiContextTypes(channelType);
  return types && { channelType, channelId, types };
};

/** Returns whether a channel type supports LTI page tabs (organization or any LTI context type). */
export const holdsLtiTabs = (channelType: ChannelEntityType) => channelType === 'organization' || !!ltiContextTypes(channelType);

/** Channel types eligible for LTI page tabs. */
export const ltiTabChannelTypes = hierarchy.channelTypes.filter(holdsLtiTabs);

interface LtiTabFacts {
  /** With the ids of its channel's ancestors: an archived one blocks the tab too. */
  link: Pick<LtiResourceLinkModel, 'enabled' | 'channelType' | 'channelId'> & AncestorIdColumns<ChannelEntityType>;
  account: Pick<ServiceAccountModel, 'status'>;
  installation: Pick<LtiInstallationModel, 'channelTypes'>;
  /** Archived channel ids for the organization, from `orgGuard` or `loadArchivedChannelIds`. */
  archivedChannelIds: ReadonlySet<string>;
}

/** Error codes explaining why an LTI page tab is blocked from opening or being enabled. */
export const ltiTabBlockReasons = [
  'lti_tab_switched_off',
  'lti_installation_not_active',
  'lti_tab_type_holds_no_tabs',
  'lti_tab_type_not_allowed',
  'lti_tab_channel_archived',
] as const;

/** Returns the current blocking error code for an LTI page tab, or null when it can open. */
export const ltiTabBlockReason = ({ link, account, installation, archivedChannelIds }: LtiTabFacts): (typeof ltiTabBlockReasons)[number] | null => {
  if (!link.enabled) return 'lti_tab_switched_off';
  if (account.status !== 'active') return 'lti_installation_not_active';
  if (!holdsLtiTabs(link.channelType)) return 'lti_tab_type_holds_no_tabs';
  if (!installation.channelTypes.includes(link.channelType)) return 'lti_tab_type_not_allowed';
  const channel = rowToCheck(link.channelType, { ...link, id: link.channelId });
  const archived = archivedChannelIds.has(link.channelId) || isBlockedByArchive('update', channel, archivedChannelIds);
  return archived ? 'lti_tab_channel_archived' : null;
};

/**
 * Rejects a blocked LTI page tab with its channel type.
 * @throws AppError 403 `lti_tab_channel_archived`, or 409 for any other block reason.
 */
export const requireLtiTabOpens = (facts: LtiTabFacts, meta: Record<string, string>) => {
  const blockReason = ltiTabBlockReason(facts);
  if (blockReason)
    throw new AppError(blockReason === 'lti_tab_channel_archived' ? 403 : 409, blockReason, 'warn', { entityType: facts.link.channelType, meta });
};
