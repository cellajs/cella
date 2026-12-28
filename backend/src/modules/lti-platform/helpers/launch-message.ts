// review:unreviewed

import { ltiNrps } from '#/lib/lti-vocabulary';
import type { LtiToolConfig } from '#/modules/lti-platform/lti-platform-schema';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { resourceUri } from '#/modules/oauth-server/resources';
import type { ChannelRef } from '#/schemas/common-schemas';

/** The parts of an LTI registration a launch reads. */
interface LaunchClient {
  ltiToolConfig: LtiToolConfig;
}

const resourceLinkMessage = (config: LtiToolConfig) => config.messages.find(({ type }) => type === 'LtiResourceLinkRequest');

/** Where a resource link launch lands: the target its message registered, else the LTI tool's own. */
export const launchTargetLinkUri = ({ ltiToolConfig }: LaunchClient) =>
  resourceLinkMessage(ltiToolConfig)?.target_link_uri ?? ltiToolConfig.target_link_uri;

/** The origins an LTI tool's launches go to, which an admin approves; a launch page posts to these alone. */
export const launchOrigins = ({
  initiateLoginUri,
  redirectUris,
  ltiToolConfig,
}: LaunchClient & { initiateLoginUri: string; redirectUris: string[] }) => {
  const targets = ltiToolConfig.messages.flatMap(({ target_link_uri }) => target_link_uri ?? []);
  const urls = [initiateLoginUri, ...redirectUris, ltiToolConfig.target_link_uri, ...targets];
  return [...new Set(urls.map((url) => new URL(url).origin))];
};

/** The `custom` claim: the LTI tool's custom parameters, overridden by its resource link message's. */
export const launchCustom = ({ ltiToolConfig }: LaunchClient): Record<string, string> => ({
  ...ltiToolConfig.custom_parameters,
  ...resourceLinkMessage(ltiToolConfig)?.custom_parameters,
});

const preloadMark = '.preload';

interface LaunchHint {
  /** The launch's one-use record. */
  rawToken: string;
  /** Whether the launch starts before the person opens the tab. */
  preload: boolean;
}

/** The `lti_message_hint` of a launch, which the LTI tool returns as it is. */
export const launchHint = ({ rawToken, preload }: LaunchHint) => (preload ? `${rawToken}${preloadMark}` : rawToken);

export const readLaunchHint = (hint: string): LaunchHint =>
  hint.endsWith(preloadMark) ? { rawToken: hint.slice(0, -preloadMark.length), preload: true } : { rawToken: hint, preload: false };

/** The NRPS URL of an LTI context's members (`listLtiMembers`), with no query: a reader appends its own params. */
export const ltiMembershipsUrl = ({ organizationId }: Pick<LtiResourceLinkModel, 'organizationId'>, context: ChannelRef) =>
  `${resourceUri({ type: 'api', organizationId })}/lti-members/${context.channelType}/${context.channelId}`;

/** The NRPS claim (`ltiClaims.namesRoleService`) of a resource link's launch in `context`, the link's own channel. */
export const launchNamesRoleService = (link: Pick<LtiResourceLinkModel, 'organizationId'>, context: ChannelRef) => ({
  context_memberships_url: ltiMembershipsUrl(link, context),
  service_versions: [ltiNrps.version],
});
