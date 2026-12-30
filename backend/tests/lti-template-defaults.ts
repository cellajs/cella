// review:unreviewed

import { appConfig, hierarchy } from 'shared';
import { isLisContextRole, isLisContextType, lisContextRoles, lisContextTypes, lisInstitutionRoles } from '#/lib/lti-vocabulary';
import type * as LtiApp from '#/lti.app';

/** The template's version of `lti.app.ts`, mocked in LTI tests: an app's own version breaks no test, and none loads it. */
export const templateLtiApp = {
  ltiLinkLabel: () => appConfig.name,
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
  ltiImportsRole: () => true,
  ltiKeepsName: () => true,
  ltiContextTypes: () => [lisContextTypes.group],
  ltiRolesFor: (_channelType, can) => (can('update') ? [lisContextRoles.instructor] : can('read') ? [lisContextRoles.learner] : []),
  ltiInstitutionRolesFor: (can) => (can('update') ? [lisInstitutionRoles.administrator] : []),
} satisfies Partial<typeof LtiApp>;
