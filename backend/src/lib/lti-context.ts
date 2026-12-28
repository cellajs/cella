// review:unreviewed

import type { ChannelEntityType } from 'shared';
import type { LtiConnection } from '#/modules/connections/connections-db';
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
