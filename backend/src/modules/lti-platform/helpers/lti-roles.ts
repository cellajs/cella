// review status:unreviewed

import { appConfig, type ChannelEntityType, checkAccess, type EntityActionType, hierarchy, rowToCheck } from 'shared';
import type { ActorBinding } from '#/core/context';
import { isLisRole } from '#/lib/lti-vocabulary';
import { linkContext } from '#/modules/lti-platform/helpers/context-channel';
import { ltiContextTypes, ltiInstitutionRolesFor, ltiRolesFor } from '#/modules/lti-platform/launch-context.app';
import type { LtiResourceLinkModel } from '#/modules/lti-platform/lti-resource-links-db';
import { accessFrom, membershipActorVars } from '#/permissions/access';

/** Every `can` the app-owned role functions may be called with: one per subset of the entity actions. */
const everyCan = Array.from(
  { length: 2 ** appConfig.entityActions.length },
  (_, allowed) => (action: EntityActionType) => (allowed & (1 << appConfig.entityActions.indexOf(action))) !== 0,
);

/**
 * Checks every input of the app-owned role functions at load: a non-empty list needs a LIS role (LTI Core 1.3, 5.3.7).
 * @throws Error naming the function and the input it answered wrongly.
 */
const validateLisRoles = () => {
  const check = (roles: string[], answer: string, can: (action: EntityActionType) => boolean) => {
    if (!roles.length || roles.some(isLisRole)) return;
    const allowed = appConfig.entityActions.filter(can).join(', ') || 'nothing';
    throw new Error(`${answer} with ${allowed} allowed sends ${roles.join(', ')}: a list of LTI roles holds a LIS role (LTI Core 1.3, 5.3.7)`);
  };
  for (const channelType of appConfig.channelEntityTypes.filter((type) => ltiContextTypes(type))) {
    for (const role of [...hierarchy.getRoles(channelType), null])
      for (const can of everyCan) check(ltiRolesFor(channelType, can, role), `ltiRolesFor(${channelType}, ${role})`, can);
  }
  for (const role of [...hierarchy.getRoles('organization'), null])
    for (const can of everyCan) check(ltiInstitutionRolesFor(can, role), `ltiInstitutionRolesFor(${role})`, can);
};

validateLisRoles();

type ChannelRow = Parameters<typeof rowToCheck>[1];

/** What a person may do in a channel, judged by `memberships` alone. */
const canIn = (personId: string, memberships: ActorBinding[], channelType: ChannelEntityType, channel: ChannelRow) => {
  const access = accessFrom({ var: membershipActorVars(personId, memberships) });
  const row = rowToCheck(channelType, channel);
  return (action: EntityActionType) => checkAccess(access, action, row).allowed;
};

/**
 * A member's LTI context roles in a channel, judged by their membership there alone: power from above changes nothing.
 * @returns No role without a membership in the channel.
 */
export const ltiRolesIn = (personId: string, membership: ActorBinding | undefined, channelType: ChannelEntityType, channel: ChannelRow) =>
  membership ? ltiRolesFor(channelType, canIn(personId, [membership], channelType, channel), membership.role) : [];

interface LtiLaunchRolesOpts {
  personId: string;
  /** The person's memberships, read at the launch. */
  memberships: ActorBinding[];
  link: Pick<LtiResourceLinkModel, 'channelType' | 'channelId' | 'organizationId' | 'audience'>;
  channel: ChannelRow;
}

/** A launch's LTI roles; on a members tab, its context roles come from the channel membership alone. */
export const ltiLaunchRoles = ({ personId, memberships, link, channel }: LtiLaunchRolesOpts) => {
  const membershipIn = (channelId: string) => memberships.find((membership) => membership.channelId === channelId);
  const membership = membershipIn(link.channelId);
  const contextRoles = !linkContext(link)
    ? []
    : link.audience === 'members'
      ? ltiRolesIn(personId, membership, link.channelType, channel)
      : ltiRolesFor(link.channelType, canIn(personId, memberships, link.channelType, channel), membership?.role ?? null);
  const organizationMembership = membershipIn(link.organizationId);
  const can = organizationMembership && canIn(personId, [organizationMembership], 'organization', { id: link.organizationId });
  return [...contextRoles, ...ltiInstitutionRolesFor(can ?? (() => false), organizationMembership?.role ?? null)];
};
