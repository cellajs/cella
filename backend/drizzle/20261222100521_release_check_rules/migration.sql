-- Hand-written: notifications of a removed tenant go before the table gets its key to the organization.
DELETE FROM "notifications" n WHERE NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."id" = n."organization_id" AND o."tenant_id" = n."tenant_id");--> statement-breakpoint
-- Hand-written: a function of the folders before this one that no side effect creates any more.
DROP FUNCTION IF EXISTS apply_count_deltas(jsonb, jsonb);--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_resource_links" DROP CONSTRAINT "lti_resource_links_installation_id_service_accounts_id_fkey";--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_actor_id_actors_id_fkey";--> statement-breakpoint
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "lti_contexts" DROP CONSTRAINT "lti_contexts_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "bundles" DROP CONSTRAINT "bundles_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "memberships" DROP CONSTRAINT "memberships_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "yjs_documents" DROP CONSTRAINT "yjs_documents_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "yjs_updates" DROP CONSTRAINT "yjs_updates_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "outcome" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "activities" ALTER COLUMN "source" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "published_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_tenant_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE INDEX "notifications_organization_id_index" ON "notifications" ("organization_id");--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_QYI7Uec9x8OE_fkey" FOREIGN KEY ("tenant_id","installation_id") REFERENCES "service_accounts"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_GU6pTFeih4UJ_fkey" FOREIGN KEY ("tenant_id","organization_id") REFERENCES "organizations"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_actor_id_service_accounts_tenant_id_id_fkey" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "service_accounts"("tenant_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_entity_type_check" CHECK ("entity_type" IN ('user', 'organization', 'attachment', 'bundle'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_resource_type_check" CHECK ("resource_type" IN ('submission', 'membership', 'invitation', 'tenant', 'system_role', 'service_account', 'api_key', 'oauth_client'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_action_check" CHECK ("action" IN ('create', 'update', 'delete'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_kind_check" CHECK ("kind" IN ('content', 'access', 'admin', 'auth'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_outcome_check" CHECK ("outcome" IN ('success', 'denied', 'failed'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_source_check" CHECK ("source" IN ('request', 'job', 'none', 'legacy'));--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_proof_type_check" CHECK ("proof_type" IN ('session', 'api_key', 'access_token'));--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_kind_check" CHECK ("kind" IN ('user', 'service_account'));--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_entity_type_check" CHECK ("entity_type" IN ('attachment'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_kind_check" CHECK ("kind" IN ('regular', 'mfa'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_device_type_check" CHECK ("device_type" IN ('desktop', 'mobile'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_auth_method_check" CHECK ("auth_method" IN ('passkey', 'magic', 'anonymous', 'lti', 'surfconext'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_stepped_up_via_check" CHECK ("stepped_up_via" IN ('passkey', 'totp', 'email', 'sso'));--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_revoked_reason_check" CHECK (("revoked_at" IS NULL) = ("revocation_reason" IS NULL));--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_kind_check" CHECK ("kind" IN ('invitation', 'magic', 'mfa-challenge', 'sso-add-identity', 'step-up', 'lti-registration', 'lti-tool-registration', 'lti-launch', 'lti-nonce', 'lti-handoff'));--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_auth_method_check" CHECK ("auth_method" IN ('passkey', 'magic', 'anonymous', 'lti', 'surfconext'));--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_channel_type_check" CHECK ("channel_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "lti_contexts" ADD CONSTRAINT "lti_contexts_import_issue_check" CHECK ("import_issue" IN ('register_again', 'address_refused', 'scope_not_granted', 'token_refused', 'members_refused', 'retrying', 'failed', 'too_many_members', 'unreadable_members', 'member_limit', 'no_role', 'inactive'));--> statement-breakpoint
ALTER TABLE "passkey_challenges" ADD CONSTRAINT "passkey_challenges_purpose_check" CHECK ("purpose" IN ('registration', 'authentication', 'mfa', 'step-up'));--> statement-breakpoint
ALTER TABLE "passkeys" ADD CONSTRAINT "passkeys_device_type_check" CHECK ("device_type" IN ('desktop', 'mobile'));--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_entity_type_check" CHECK ("entity_type" IN ('bundle'));--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_status_check" CHECK ("status" IN ('building', 'ready', 'failed'));--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_status_check" CHECK ("status" IN ('pending', 'active', 'disabled'));--> statement-breakpoint
ALTER TABLE "sync_incidents" ADD CONSTRAINT "sync_incidents_reason_check" CHECK ("reason" IN ('requested', 'lost_slot', 'lost_counters', 'wrong_books', 'interrupted', 'bulk_write'));--> statement-breakpoint
ALTER TABLE "sync_state" ADD CONSTRAINT "sync_state_requested_check" CHECK ("requested" IN ('verify', 'rebuild'));--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_channel_type_check" CHECK ("channel_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "lti_resource_links" ADD CONSTRAINT "lti_resource_links_audience_check" CHECK ("audience" IN ('members', 'editors'));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_channel_type_check" CHECK ("channel_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_status_check" CHECK ("status" IN ('draft', 'pending', 'declined'));--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_channel_type_check" CHECK ("channel_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_check" CHECK (("channel_type" = 'organization' AND "role" IN ('admin', 'member')));--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_digest_check" CHECK ("digest" IN ('off', 'daily', 'weekly'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("kind" IN ('mention', 'comment', 'reply', 'bundle.ready', 'bundle.failed'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_product_type_check" CHECK ("product_type" IN ('attachment', 'bundle'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_channel_type_check" CHECK ("channel_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "signing_keys" ADD CONSTRAINT "signing_keys_status_check" CHECK ("status" IN ('next', 'current', 'previous'));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_entity_type_check" CHECK ("entity_type" IN ('organization'));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_default_language_code_check" CHECK ("default_language_code" IN ('en'));--> statement-breakpoint
ALTER TABLE "seen_by" ADD CONSTRAINT "seen_by_product_type_check" CHECK ("product_type" IN ('attachment', 'bundle'));--> statement-breakpoint
ALTER TABLE "service_accounts" ADD CONSTRAINT "service_accounts_status_check" CHECK ("status" IN ('pending', 'active', 'disabled'));--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_kind_check" CHECK ("kind" IN ('waitlist', 'info', 'contact'));--> statement-breakpoint
ALTER TABLE "system_roles" ADD CONSTRAINT "system_roles_role_check" CHECK ("role" IN ('admin'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_kind_check" CHECK ("kind" IN ('live', 'test', 'demo'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_status_check" CHECK ("status" IN ('active', 'suspended', 'deleted'));--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_id_check" CHECK ("id" ~ '^[a-z0-9-]+$');--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_kind_check" CHECK ("kind" IN ('sso', 'lti'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_entity_type_check" CHECK ("entity_type" IN ('user'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_language_code_check" CHECK ("language_code" IN ('en'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_contrast_check" CHECK ("contrast" IN ('system', 'more'));--> statement-breakpoint
ALTER TABLE "yjs_documents" ADD CONSTRAINT "yjs_documents_entity_type_check" CHECK ("entity_type" IN ('attachment', 'bundle'));--> statement-breakpoint
ALTER TABLE "yjs_updates" ADD CONSTRAINT "yjs_updates_entity_type_check" CHECK ("entity_type" IN ('attachment', 'bundle'));--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_revocation_reason_check", ADD CONSTRAINT "sessions_revocation_reason_check" CHECK ("revocation_reason" IN ('sign_out', 'other_session', 'mfa_enabled', 'admin_revoke', 'session_cap', 'replaced', 'iframe_closed'));--> statement-breakpoint
ALTER POLICY "attachments_tenant_policy" ON "attachments" TO public USING ("attachments"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "bundles_tenant_policy" ON "bundles" TO public USING ("bundles"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "yjs_documents_tenant_policy" ON "yjs_documents" TO public USING ("yjs_documents"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));--> statement-breakpoint
ALTER POLICY "yjs_updates_tenant_policy" ON "yjs_updates" TO public USING ("yjs_updates"."tenant_id" = (SELECT NULLIF(current_setting('app.tenant_id', true), '')));