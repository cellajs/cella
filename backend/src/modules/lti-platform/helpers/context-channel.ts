// review status:unreviewed

import { appConfig, type ChannelEntityType } from 'shared';
import { AppError } from '#/core/error';
import { ltiContextTypes } from '#/modules/lti-platform/launch-context.app';
import type { LtiInstallationModel } from '#/modules/lti-platform/lti-installations-db';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/** The LTI context a resource link launches as: its own channel and LIS context types, or null for a type with none. */
export const linkContext = ({ channelType, channelId }: Pick<LtiResourceLinkModel, 'channelType' | 'channelId'>) => {
  const types = ltiContextTypes(channelType);
  return types && { channelType, channelId, types };
};

/** Whether a channel type holds LTI tabs: an LTI context type, or the organization even when it is no context. */
export const holdsLtiTabs = (channelType: ChannelEntityType) => channelType === 'organization' || !!ltiContextTypes(channelType);

/** The channel types an admin may allow an LTI tool in. */
export const ltiTabChannelTypes = appConfig.channelEntityTypes.filter(holdsLtiTabs);

interface LtiTabFacts {
  link: Pick<LtiResourceLinkModel, 'enabled' | 'channelType' | 'channelId'>;
  account: Pick<ServiceAccountModel, 'status'>;
  installation: Pick<LtiInstallationModel, 'channelTypes'>;
  /** The organization's archived channel ids, from `orgGuard` or `loadArchivedChannelIds`. */
  archivedChannelIds: ReadonlySet<string>;
}

/** Reasons a tab does not open or cannot be placed or switched on; each is an error type with its own text. */
export const ltiTabRefusals = [
  'lti_tab_switched_off',
  'lti_installation_not_active',
  'lti_tab_type_holds_no_tabs',
  'lti_tab_type_not_allowed',
  'lti_tab_channel_archived',
] as const;

/**
 * Why a tab does not open now, or null when it opens.
 * No refusal is stored: a tab closed by a disabled LTI tool, a withdrawn type or an archive reopens once undone.
 */
export const ltiTabRefusal = ({ link, account, installation, archivedChannelIds }: LtiTabFacts): (typeof ltiTabRefusals)[number] | null => {
  if (!link.enabled) return 'lti_tab_switched_off';
  if (account.status !== 'active') return 'lti_installation_not_active';
  if (!holdsLtiTabs(link.channelType)) return 'lti_tab_type_holds_no_tabs';
  if (!installation.channelTypes.includes(link.channelType)) return 'lti_tab_type_not_allowed';
  return archivedChannelIds.has(link.channelId) ? 'lti_tab_channel_archived' : null;
};

/**
 * Refuses a tab that does not open, with its channel's type.
 * @throws AppError 403 `lti_tab_channel_archived`, 409 with any other refusal.
 */
export const requireLtiTabOpens = (facts: LtiTabFacts, meta: Record<string, string>) => {
  const refusal = ltiTabRefusal(facts);
  if (refusal) throw new AppError(refusal === 'lti_tab_channel_archived' ? 403 : 409, refusal, 'warn', { entityType: facts.link.channelType, meta });
};
