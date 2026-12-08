import { appConfig, type ChannelEntityType } from 'shared';
import { AppError } from '#/core/error';
import { ltiContextTypes } from '#/modules/lti-platform/launch-context.app';
import type { LtiInstallationModel } from '#/modules/lti-platform/lti-installations-db';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/**
 * The LTI context a resource link launches as: its own channel, with the LIS context types `ltiContextTypes` gives its
 * type; null when that type is no context. A launch names it, and the installation reads its people.
 */
export const linkContext = ({ channelType, channelId }: Pick<LtiResourceLinkModel, 'channelType' | 'channelId'>) => {
  const types = ltiContextTypes(channelType);
  return types && { channelType, channelId, types };
};

/**
 * Whether a channel type holds LTI tabs: a type the app makes an LTI context, and the organization, whose tabs launch
 * without a context when it is none.
 */
export const holdsLtiTabs = (channelType: ChannelEntityType) => channelType === 'organization' || !!ltiContextTypes(channelType);

/** The channel types that hold LTI tabs (`holdsLtiTabs`): those an admin may allow an LTI tool in. */
export const ltiTabChannelTypes = appConfig.channelEntityTypes.filter(holdsLtiTabs);

interface LtiTabFacts {
  link: Pick<LtiResourceLinkModel, 'enabled' | 'channelType' | 'channelId'>;
  account: Pick<ServiceAccountModel, 'status'>;
  installation: Pick<LtiInstallationModel, 'channelTypes'>;
  /** The organization's archived channels, as `orgGuard` or `loadArchivedChannelIds` reads them. */
  archivedChannelIds: ReadonlySet<string>;
}

/** Why a tab does not open, or cannot be placed or switched on (`ltiTabClosure`), each an error type with a text of its own. */
export const ltiTabClosures = [
  'lti_tab_switched_off',
  'lti_installation_not_active',
  'lti_tab_type_holds_no_tabs',
  'lti_tab_type_not_allowed',
  'lti_tab_channel_archived',
] as const;

/**
 * Why a tab does not open now, null when it opens: it is switched off, its LTI tool waits for approval or is disabled,
 * its channel's type holds no tabs (`holdsLtiTabs`) or is not allowed for it, or its channel is archived. Read where a
 * tab is used: the tab list, placing it, switching it on, the start of a launch, the launch and the binding an LTI
 * tool's token reads members with. Nothing is written when one of these changes: a tab closed by a disabled LTI tool,
 * a withdrawn type or an archive opens again once that is undone.
 */
export const ltiTabClosure = ({ link, account, installation, archivedChannelIds }: LtiTabFacts): (typeof ltiTabClosures)[number] | null => {
  if (!link.enabled) return 'lti_tab_switched_off';
  if (account.status !== 'active') return 'lti_installation_not_active';
  if (!holdsLtiTabs(link.channelType)) return 'lti_tab_type_holds_no_tabs';
  if (!installation.channelTypes.includes(link.channelType)) return 'lti_tab_type_not_allowed';
  return archivedChannelIds.has(link.channelId) ? 'lti_tab_channel_archived' : null;
};

/**
 * Refuses a tab that does not open (`ltiTabClosure`), with its channel's type.
 * @throws AppError 403 `lti_tab_channel_archived`, 409 with any other closure.
 */
export const requireLtiTabOpens = (facts: LtiTabFacts, meta: Record<string, string>) => {
  const closure = ltiTabClosure(facts);
  if (closure) throw new AppError(closure === 'lti_tab_channel_archived' ? 403 : 409, closure, 'warn', { entityType: facts.link.channelType, meta });
};
