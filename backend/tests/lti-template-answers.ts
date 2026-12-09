import { hierarchy } from 'shared';
import { isLisContextRole, isLisContextType, lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import type * as LtiContextChannel from '#/modules/auth/flows/lti/lti-context-channel.app';
import type * as LaunchContext from '#/modules/lti-platform/launch-context.app';

/** The template's answers in the two `.app` files the LTI tests mock: an app's own answers break no test. */
export const templateLtiContextChannel = (actual: typeof LtiContextChannel): typeof LtiContextChannel => ({
  ...actual,
  ltiContextChannelType: ({ types }) => (!types.length || types.some(isLisContextType) ? 'organization' : null),
  createLtiContextChannel: async (_ctx, { context }) => {
    throw new Error(`the template creates no channel for LTI context ${context.id}`);
  },
  ltiContextRole: ({ channelType, ltiRoles }) =>
    ltiRoles.includes(lisContextRoles.instructor) || ltiRoles.includes(lisContextRoles.administrator)
      ? hierarchy.getMostPrivilegedRole(channelType)
      : ltiRoles.some(isLisContextRole)
        ? hierarchy.getLeastPrivilegedRole(channelType)
        : null,
});

export const templateLaunchContext = (actual: typeof LaunchContext): typeof LaunchContext => ({
  ...actual,
  ltiContextTypes: () => [lisContextTypes.group],
  ltiRolesFor: (_channelType, can) => (can('update') ? [lisContextRoles.instructor] : can('read') ? [lisContextRoles.learner] : []),
  ltiInstitutionRolesFor: (can) => (can('update') ? [lisInstitutionRoles.administrator] : []),
});
