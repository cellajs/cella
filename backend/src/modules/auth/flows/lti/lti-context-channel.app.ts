// review:unreviewed

import { type ChannelEntityType, hierarchy } from 'shared';
import { isLisContextRole, isLisContextType, lisContextRoles } from '#/lib/lti-vocabulary';
import type { LtiConnection } from '#/modules/connections/connections-db';
import type { MembershipChannel } from '#/modules/memberships/helpers/membership-helpers';
import type { MembershipModel } from '#/modules/memberships/memberships-db';
import type { OrganizationMemberContext } from '#/modules/organization/operations/member-context';
import type { OrganizationModel } from '#/modules/organization/organization-db';

/** An LTI context from a launch claim (LTI Core 1.3, section 5.4.1). */
export interface LtiContext {
  id: string;
  label?: string;
  title?: string;
  /** Context types as full URIs, a LIS type's short name mapped (`lisContextTypes`); empty when the platform sends none. */
  types: string[];
}

/** What creating a context's channel is handed. */
export interface LtiContextChannelFacts {
  /** The organization of the connection's tenant: the channel goes below it. */
  organization: OrganizationModel;
  context: LtiContext;
  /** The channel type returned by `ltiContextChannelType` for the context. */
  channelType: ChannelEntityType;
  /** The creator to record: the connection's service account, since the person of the launch may hold any role. */
  createdBy: string;
}

/** What a launch or a member import hands `ltiContextRole`. */
export interface LtiRoleFacts {
  /**
   * The person's LTI roles as full URIs, as the platform sent them: context roles (`lisContextRoles`), and any
   * institution or system roles beside them (`lisInstitutionRoles`, `lisSystemRoles`). A platform's admin who is not
   * enrolled may arrive with institution roles alone.
   */
  ltiRoles: string[];
  /** The type of the context's channel the role is for. */
  channelType: ChannelEntityType;
  /** The connection the launch came through, without its key: an app may map roles per institution. */
  connection: Omit<LtiConnection, 'privateJwk'>;
}

/**
 * Maps an LTI context to a channel type, or null to treat the launch as contextless (provisions no new members).
 * Apps customize this pinned file to map contexts to sub-organization channels or the organization itself.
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
export const createLtiContextChannel = async (
  _memberCtx: OrganizationMemberContext,
  { context }: LtiContextChannelFacts,
): Promise<MembershipChannel> => {
  throw new Error(`createLtiContextChannel: the template creates no channel for LTI context ${context.id}`);
};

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
export const ltiContextRole = ({ channelType, ltiRoles }: LtiRoleFacts): MembershipModel['role'] | null => {
  if (ltiRoles.some((role) => instructorRoles.includes(role))) return hierarchy.getMostPrivilegedRole(channelType);
  return ltiRoles.some(isLisContextRole) ? hierarchy.getLeastPrivilegedRole(channelType) : null;
};
