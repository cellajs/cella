// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import {
  ltiLaunchHandlers,
  ltiMemberHandlers,
  ltiPlatformHandlers,
  ltiResourceLinkHandlers,
  ltiTabHandlers,
} from '#/modules/lti-platform/lti-platform-handlers';

defineBackendModule({
  name: 'lti-platform',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `LTI 1.3 platform endpoints for registering, approving, and launching external LTI tools within an
    organization. Organization admins manage the organization's installations (including allowed user claims and token
    scopes) and bind them to channels as resource-link tabs that launch signed ID tokens in an iframe. Approved tools
    can also read channel rosters via Names and Role Provisioning Services (NRPS) 2.0.`,
  routes: [
    { path: '/organizations/:organizationId/lti-installations', app: ltiPlatformHandlers },
    { path: '/organizations/:organizationId/lti-tabs', app: ltiTabHandlers },
    { path: '/organizations/:organizationId/lti-resource-links', app: ltiResourceLinkHandlers },
    { path: '/organizations/:organizationId/lti-members', app: ltiMemberHandlers },
    { path: '/lti-launches', app: ltiLaunchHandlers },
  ],
});
