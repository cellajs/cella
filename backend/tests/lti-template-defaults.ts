// review:unreviewed

import { hierarchy } from 'shared';
import { isLisContextRole, isLisContextType, lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import type * as LtiApp from '#/lti.app';

/** The template's version of `lti.app.ts`, mocked in LTI tests: an app's own version breaks no test. */
export const templateLtiApp = (actual: typeof LtiApp): typeof LtiApp => ({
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
  ltiContextTypes: () => [lisContextTypes.group],
  ltiRolesFor: (_channelType, can) => (can('update') ? [lisContextRoles.instructor] : can('read') ? [lisContextRoles.learner] : []),
  ltiInstitutionRolesFor: (can) => (can('update') ? [lisInstitutionRoles.administrator] : []),
});
