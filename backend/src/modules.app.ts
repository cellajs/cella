// review status:unreviewed

/**
 * Backend module composition root: importing this file runs every module's `defineBackendModule` and register calls,
 * which fill the mutation bus, yjs materializers, and shared module metadata. Imported once per entrypoint that
 * reaches those registries (app `routes.ts`, MCP service, seed script).
 */
import '#/modules/activities/activities-module';
import '#/modules/actors/actors-module';
import '#/modules/attachment/attachment-module';
import '#/modules/auth/auth-module';
import '#/modules/bundle/bundle-module';
import '#/modules/entities/entities-module';
import '#/modules/link-cards/link-cards-module';
import '#/modules/share-links/share-links-module';
import '#/modules/lti-platform/lti-platform-module';
import '#/modules/mcp/mcp-module';
import '#/modules/me/me-module';
import '#/modules/oauth-server/oauth-server-module';
import '#/modules/memberships/memberships-module';
import '#/modules/metrics/metrics-module';
import '#/modules/notification/notification-module';
import '#/modules/organization/organization-module';
import '#/modules/push/push-module';
import '#/modules/requests/requests-module';
import '#/modules/seen/seen-module';
import '#/modules/service-accounts/service-accounts-module';
import '#/modules/system/system-module';
import '#/modules/tenants/tenants-module';
import '#/modules/connections/connections-module';
import '#/modules/user/user-module';
import '#/modules/yjs/yjs-module';
