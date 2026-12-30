// review:unreviewed

import { appConfig, type ChannelEntityType, type EntityActionType, type EntityRole, hierarchy } from 'shared';
import type { LtiContext, LtiContextChannelFacts, LtiRoleFacts } from '#/lib/lti-context';
import { isLisContextRole, isLisContextType, lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import type { MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import type { OrganizationMemberContext } from '#/modules/organization/operations/member-context';

// The app as an LTI tool: a platform's launch opens the app.

/** The label a platform shows on the app's launch link, such as a course tab; registered once, with the LTI tool. Default: the app's name. */
export const ltiLinkLabel = () => appConfig.name;

/**
 * Maps an LTI context to a channel type, or null to treat the launch as contextless (provisions no new members).
 * Default: `'organization'` for LIS course/group types or empty types; null otherwise (e.g. Canvas Account/User navigation).
 */
export const ltiContextChannelType = ({ types }: LtiContext): ChannelEntityType | null =>
  !types.length || types.some(isLisContextType) ? 'organization' : null;

/**
 * Creates the sub-organization channel for an LTI context on its first launch, whatever the role of its person.
 * Runs inside the launch's tenant transaction as that person: insert via `insertWithinTenantQuota(memberCtx, '<type>',
 * insert)` with `createdBy` and dispatch `<type>.created` with `memberCtx`. Check none of the person's permissions and
 * give them no membership: the launch assigns their mapped role after this returns.
 * Never called while `ltiContextChannelType` returns `'organization'`.
 */
export async function createLtiContextChannel(
  _memberCtx: OrganizationMemberContext,
  { context }: LtiContextChannelFacts,
): Promise<MembershipChannel> {
  throw new Error(`createLtiContextChannel: the template creates no channel for LTI context ${context.id}`);
}

/** The context roles the template's `ltiContextRole` maps to the most privileged role. */
const instructorRoles: readonly string[] = [lisContextRoles.instructor, lisContextRoles.administrator];

/**
 * Maps LTI roles to a channel role for `channelType`, or null to reject the launch and skip the person during import.
 * Unknown roles fall back to the channel's least privileged role; organization membership always uses the least privileged role.
 * Re-applied on every launch for sub-organization channels. Default:
 * - Instructor or Administrator context role: most privileged role
 * - Any other context role: least privileged role
 * - Institution/system roles alone or no roles: null
 */
export function ltiContextRole({ channelType, ltiRoles }: LtiRoleFacts): MembershipModel['role'] | null {
  if (ltiRoles.some((role) => instructorRoles.includes(role))) return hierarchy.getMostPrivilegedRole(channelType);
  return ltiRoles.some(isLisContextRole) ? hierarchy.getLeastPrivilegedRole(channelType) : null;
}

/**
 * Whether a member import adds a person of this role to the context's channel before they open the app themselves.
 * `role` is what `ltiContextRole` returned. An import still updates and ends the memberships of people who are
 * members already, whatever their role. Default: every role.
 */
export const ltiImportsRole = (_channelType: ChannelEntityType, _role: MembershipModel['role']): boolean => true;

/**
 * Whether the app stores the name a platform releases for a person of this role; without one the account is called `c:anonymous`.
 * `role` is their role in the launched or imported channel, and their organization role in a launch without a context.
 * A stored name stays when the person later gets a role that keeps none. Default: every role.
 */
export const ltiKeepsName = (_channelType: ChannelEntityType, _role: MembershipModel['role']): boolean => true;

// The app as an LTI platform: a channel's tab launches an external tool.

/**
 * The LIS context types a channel type sends as an LTI context (`lisContextTypes`), or null for a type that is none: its
 * tabs launch without a context. Only a context's channel holds LTI tabs, the organization excepted. Default: every
 * channel is a group.
 */
export const ltiContextTypes = (_channelType: ChannelEntityType): string[] | null => [lisContextTypes.group];

/**
 * The LTI context roles a launch or a member row sends for a person, as full URIs (`lisContextRoles`). `can` is what the
 * permission engine lets them do in the context channel, judged as the tab's audience admitted them: on a tab for its
 * members and in a member row by their one membership there, on a tab for its editors by all they hold. `role` is their
 * role in that channel, null without a membership there: an app tells roles with the same rights apart by it.
 * Default: whoever may update the channel is an Instructor, whoever may only read it a Learner.
 */
export const ltiRolesFor = (_channelType: ChannelEntityType, can: (action: EntityActionType) => boolean, _role: EntityRole | null): string[] =>
  can('update') ? [lisContextRoles.instructor] : can('read') ? [lisContextRoles.learner] : [];

/**
 * The LIS institution roles every launch sends, with or without a context, as full URIs (`lisInstitutionRoles`). `can`
 * is what the person's own membership in the organization lets them do there, false for every action without one, and
 * `role` that membership's role, null without one. Default: Administrator for whoever may update the organization.
 */
export const ltiInstitutionRolesFor = (can: (action: EntityActionType) => boolean, _role: EntityRole | null): string[] =>
  can('update') ? [lisInstitutionRoles.administrator] : [];
