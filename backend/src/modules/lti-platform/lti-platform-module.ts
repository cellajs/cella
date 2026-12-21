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
    organization. Organization admins manage tenant-scoped installations (including allowed user claims and token
    scopes) and bind them to channels as resource-link tabs that launch signed ID tokens in an iframe. Approved tools
    can also read channel rosters via Names and Role Provisioning Services (NRPS) 2.0.`,
  routes: [
    { path: '/tenants/:tenantId/organizations/:organizationId/lti-installations', app: ltiPlatformHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/lti-tabs', app: ltiTabHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/lti-resource-links', app: ltiResourceLinkHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/lti-members', app: ltiMemberHandlers },
    { path: '/lti-launches', app: ltiLaunchHandlers },
  ],
});
